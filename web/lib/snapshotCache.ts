import type { ChainKey } from "./chains";
import type { Address } from "viem";
import { fetchPoolsMarketStats, poolStatsReadAt, usdVolumeToOkbWei, type PoolMarketStats } from "./marketData";
import { okpadBrandWarning, type BrandWarning } from "./brandWarning";
import { isOfficialToken } from "./impersonation";
import { MAX_FIRST_ROWS, MAX_LISTED, publicList } from "./publicList";
import { aggregateExploreTokens, isHiddenExploreToken, isImpersonationToken, isTestLaunchToken, publicLaunchSnapshot } from "./config";
import { withDeadline } from "./deadline";
import { readHiddenTokensShared, rememberOfficialToken } from "./hiddenListCache";
import { attachUsdPrices, readQuoteUsdPrices } from "./prices";
import { QUOTE_ASSETS } from "./quotes";
import { getPublicClient, readLaunchedToken, readLaunchpadState, readTelemetry, watchToken, type TokenRow } from "./rpc";
import { quoteUsdPricesFromJson, snapshotToJson, tokenToJson, type LaunchSnapshot, type SnapshotToken, type TokenSnapshot } from "./snapshotCodec";
import { SlidingWindowIpRateLimiter } from "./rpcGuard";
import { completeSnapshot } from "./snapshotMerge";
import { createLaunchCheck, launchedOnAny, type LaunchCheck } from "./tokenLookup";
import { ALL_SUITES } from "./suites";

const FRESH_MS = 8_000;
const STALE_MS = 60_000;
/** When X Layer cannot be read, the last good list is shown for up to this long. */
const LAST_GOOD_MS = 15 * 60_000;
const FIRST_READ_MS = 9_000;
const REFRESH_READ_MS = 3_000;

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

/** With thousands of tokens one refresh costs more, so the list is rebuilt less often. */
function freshMs(tokens: number): number {
  return tokens > 1_000 ? 15_000 : FRESH_MS;
}
/** After a failed read the chain gets a rest, instead of a new attempt for every visitor. */
const RETRY_MS = 3_000;
const retryAfter = new Map<ChainKey, number>();
/** Waiting for GeckoTerminal never holds up the first list by more than this. Its answer is used on the next refresh. */
const STATS_WAIT_MS = 1_200;

const snapshotCache = new Map<ChainKey, CacheEntry<LaunchSnapshot>>();
/** Chains whose list still misses launches, so the next read starts sooner. */
const catchingUp = new Set<ChainKey>();
const CATCH_UP_MS = 2_000;
const snapshotInflight = new Map<ChainKey, Promise<LaunchSnapshot>>();

/** Pools to ask GeckoTerminal about, most useful first: price moved, then newest, then the ones that waited longest. */
function statsOrder(tokens: readonly TokenRow[]): Address[] {
  if (tokens.length <= 90) return tokens.map((t) => t.pool);
  const moved = tokens.filter((t) => t.marketCap * 100n > t.startingMc * 102n).sort((a, b) => (b.marketCap > a.marketCap ? 1 : -1));
  const waiting = [...tokens].sort((a, b) => poolStatsReadAt(a.pool) - poolStatsReadAt(b.pool));
  return [...moved.slice(0, 40), ...tokens.slice(-20).reverse(), ...waiting].map((t) => t.pool);
}

/** Name, ticker and links never change after launch, so each token is checked once. */
const brandChecks = new Map<string, BrandWarning | null>();
function brandCheck(token: SnapshotToken): BrandWarning | null {
  const known = brandChecks.get(token.address);
  if (known !== undefined) return known;
  const warning = okpadBrandWarning(token);
  if (brandChecks.size >= 50_000) brandChecks.clear();
  brandChecks.set(token.address, warning);
  return warning;
}

async function buildSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const [state, telemetry, quoteUsd] = await Promise.all([
    readLaunchpadState(chainKey),
    readTelemetry(chainKey),
    readQuoteUsdPrices(
      chainKey,
      QUOTE_ASSETS.filter((asset) => asset.kind === "okb" || asset.kind === "usdc"),
    ),
  ]);
  if (state.catchingUp && state.tokens.length > 1_000) catchingUp.add(chainKey);
  else catchingUp.delete(chainKey);
  const needed = QUOTE_ASSETS.filter((asset) =>
    state.tokens.some((token) => token.quote.toLowerCase() === asset.address.toLowerCase()),
  );
  const missing = needed.filter((asset) => !(quoteUsd[asset.id] > 0) && (asset.kind === "stock" || asset.kind === "coin"));
  const [extraPrices, poolStats] = await Promise.all([
    missing.length ? readQuoteUsdPrices(chainKey, missing) : Promise.resolve({} as Record<string, number>),
    withDeadline(fetchPoolsMarketStats(chainKey, statsOrder(state.tokens)), STATS_WAIT_MS).catch(() => ({}) as Record<string, PoolMarketStats>),
  ]);
  // A read of a few pairs answers 0 for all the others, which must not replace a price we have.
  const live = { ...quoteUsd, ...Object.fromEntries(Object.entries(extraPrices).filter(([, usd]) => usd > 0)) };
  const pricedTokens = await attachUsdPrices(chainKey, state.tokens, live);
  const okbUsd = live.OKB > 0 ? live.OKB : 0;
  const tokens = pricedTokens.map((token) => {
    const market = poolStats[token.pool.toLowerCase()];
    if (!market) return token;
    const volumeOkb = usdVolumeToOkbWei(market.volume24hUsd, okbUsd);
    return {
      ...token,
      volume24hUsd: market.volume24hUsd,
      volumeOkb: volumeOkb > 0n ? volumeOkb : token.volumeOkb,
      priceChange24hPct: market.priceChange24hPct,
      txns24h: market.txns24h,
    };
  });
  const snapshot = snapshotToJson({
    chainKey,
    deployed: state.deployed,
    launchFee: state.launchFee,
    blockNumber: telemetry.blockNumber,
    chainId: telemetry.chainId,
    feeRouter: state.feeRouter,
    tokens,
    quoteUsdPrices: live,
    incompleteSuites: state.incompleteSuites,
  });
  // Set before anything filters fakes, so the real token is never one of them.
  await rememberOfficialToken(state.feeRouter?.mainToken);
  for (const token of snapshot.tokens) {
    const warning = isOfficialToken(token.address) ? null : brandCheck(token);
    if (warning) token.brandWarning = warning;
  }
  return completeSnapshot(snapshot, snapshotCache.get(chainKey)?.value ?? null);
}

/** Lists made from one full snapshot, kept until the next one so a flood of requests does no work twice. */
type PublicLists = { hidden: string; all: LaunchSnapshot; listed: LaunchSnapshot; first: LaunchSnapshot; json?: string };
const publicLists = new WeakMap<LaunchSnapshot, PublicLists>();

async function readPublicLists(chainKey: ChainKey): Promise<PublicLists> {
  const full = await readCachedLaunchSnapshotFull(chainKey);
  // Tokens the owner hid after reports (plan item 23) stay out of public lists.
  const ownerHidden = await readHiddenTokensShared();
  const hidden = [...ownerHidden].sort().join();
  const known = publicLists.get(full);
  if (known?.hidden === hidden) return known;
  const visible = publicLaunchSnapshot(full);
  const kept = visible.tokens.filter((t) => !ownerHidden.has(t.address.toLowerCase()) && !isTestLaunchToken(t));
  const all = kept.length === visible.tokens.length ? visible : { ...visible, tokens: kept };
  const lists = { hidden, all, listed: publicList(all, MAX_LISTED), first: publicList(all, MAX_FIRST_ROWS) };
  publicLists.set(full, lists);
  return lists;
}

/** Public token list. With more than MAX_LISTED tokens it holds the most useful ones and `tokenCount` says how many exist. */
export async function getLaunchSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  return (await readPublicLists(chainKey)).listed;
}

/** First rows for the home page's HTML. */
export async function getFirstSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  return (await readPublicLists(chainKey)).first;
}

/** The public list as text, written once per refresh. */
export async function getLaunchSnapshotJson(chainKey: ChainKey): Promise<string> {
  const lists = await readPublicLists(chainKey);
  return (lists.json ??= JSON.stringify(lists.listed));
}

/** Every public token, for search on the server. Too large to send to a browser. */
export async function getAllPublicTokens(chainKey: ChainKey): Promise<readonly SnapshotToken[]> {
  return (await readPublicLists(chainKey)).all.tokens;
}

export async function readCachedLaunchSnapshotFull(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const now = Date.now();
  const cached = snapshotCache.get(chainKey);
  if (cached && cached.freshUntil > now) return cached.value;

  if ((retryAfter.get(chainKey) ?? 0) > now && !snapshotInflight.has(chainKey)) {
    if (cached && cached.staleUntil - STALE_MS + LAST_GOOD_MS > now) return cached.value;
    throw new Error("The token list could not be read");
  }
  const task = refreshSnapshot(chainKey);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  const lastGood = cached && cached.staleUntil - STALE_MS + LAST_GOOD_MS > now ? cached.value : null;
  try {
    return await withDeadline(task, lastGood ? REFRESH_READ_MS : FIRST_READ_MS, "Token list");
  } catch (error) {
    if (lastGood) return lastGood;
    throw error;
  }
}

/** Builds a new snapshot, or joins the one already being built. */
function refreshSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const pending = snapshotInflight.get(chainKey);
  if (pending) return pending;

  const task = buildSnapshot(chainKey)
    .then((value) => {
      const stamped = Date.now();
      snapshotCache.set(chainKey, { value, freshUntil: stamped + (catchingUp.has(chainKey) ? CATCH_UP_MS : freshMs(value.tokens.length)), staleUntil: stamped + STALE_MS });
      return value;
    })
    .catch((error: unknown) => {
      retryAfter.set(chainKey, Date.now() + RETRY_MS);
      throw error;
    })
    .finally(() => {
      snapshotInflight.delete(chainKey);
    });
  snapshotInflight.set(chainKey, task);
  return task;
}

const checkMainnetLaunch = createLaunchCheck((address) =>
  launchedOnAny(
    ALL_SUITES.map((suite) => suite.factory),
    (factory) =>
      getPublicClient("mainnet").readContract({
        address: factory,
        abi: [
          { type: "function", name: "isLaunchToken", stateMutability: "view", inputs: [{ name: "token", type: "address" }], outputs: [{ type: "bool" }] },
        ] as const,
        functionName: "isLaunchToken",
        args: [address],
      }),
  ),
);

/** Rows read on their own: launched after the list was built, or not priced yet. */
const SINGLE_FRESH_MS = 15_000;
const singleRows = new Map<string, { row: SnapshotToken; until: number }>();
const singleBudget = new SlidingWindowIpRateLimiter(120, 60_000, 1);

async function readSingleRow(chainKey: ChainKey, address: `0x${string}`, full: LaunchSnapshot): Promise<SnapshotToken | null> {
  const key = chainKey + ":" + address;
  const hit = singleRows.get(key);
  if (hit && hit.until > Date.now()) return hit.row;
  if (!singleBudget.allow("all").allowed) return hit?.row ?? null;
  const read = await withDeadline(readLaunchedToken(chainKey, address), 4_000).catch(() => null);
  if (!read) return hit?.row ?? null;
  const [priced] = await attachUsdPrices(chainKey, [read], quoteUsdPricesFromJson(full.quoteUsdPrices));
  const row = tokenToJson(priced!);
  const warning = isOfficialToken(address) ? null : brandCheck(row);
  if (warning) row.brandWarning = warning;
  if (singleRows.size >= 1_000) singleRows.delete(singleRows.keys().next().value!);
  singleRows.set(key, { row, until: Date.now() + SINGLE_FRESH_MS });
  return row;
}

/** Made-up addresses each cost chain reads, so an instance only looks up so many a minute. */
const lookupBudget = new SlidingWindowIpRateLimiter(120, 60_000, 1);

export async function getTokenSnapshot(chainKey: ChainKey, address: string): Promise<TokenSnapshot> {
  const { snapshot, check } = await findToken(chainKey, address);
  // A real launch that is missing from the list belongs to a suite that could not be read: an error, not "not found".
  if (!snapshot.token && !snapshot.impersonation && chainKey === "mainnet" && check !== "unknown") {
    throw new Error("Token list is incomplete right now.");
  }
  return snapshot;
}

/** Token row for one address, plus whether the address is a real launch when no row was found. */
export async function findToken(chainKey: ChainKey, address: string): Promise<{ snapshot: TokenSnapshot; check: LaunchCheck }> {
  const wanted = address.toLowerCase() as `0x${string}`;
  const pick = (full: LaunchSnapshot): TokenSnapshot => {
    // Direct token pages keep working for tokens the owner hid from public lists.
    // Impersonation rows stay in this lookup so the token page can show the unofficial notice.
    const snapshot = publicLaunchSnapshot(full);
    const found = aggregateExploreTokens(full.tokens).find((row) => row.address.toLowerCase() === wanted) ?? null;
    // Tokens that impersonate OKPad are not served for trading, share cards or market data; the token page
    // shows an "unofficial token" notice instead (see lib/impersonation.ts).
    const impersonation = found !== null && isImpersonationToken(found);
    return {
      chainKey,
      deployed: snapshot.deployed,
      feeRouter: snapshot.feeRouter,
      token: impersonation ? null : found,
      impersonation,
    };
  };
  const full = await readCachedLaunchSnapshotFull(chainKey);
  const snapshot = pick(full);
  if (snapshot.impersonation) return { snapshot, check: "launched" };
  if (snapshot.token) {
    // Opened tokens are refreshed with every list. One that has no price yet is read right now.
    watchToken(wanted);
    const row = snapshot.token.unread ? await readSingleRow(chainKey, wanted, full) : null;
    return { snapshot: row ? { ...snapshot, token: row } : snapshot, check: "launched" };
  }
  // Internal pre-launch verification tokens are never served on their own token page, API, or share card.
  if (isHiddenExploreToken(address)) return { snapshot, check: "unknown" };
  const check = chainKey === "mainnet" && lookupBudget.allow("all").allowed ? await checkMainnetLaunch(wanted) : "unsure";
  if (check !== "launched") return { snapshot, check };
  // Launched after the cached list was built. Reading this one token is much cheaper than a new list.
  const row = await readSingleRow(chainKey, wanted, full);
  return { snapshot: row ? pick({ ...full, tokens: [row] }) : snapshot, check };
}

export const SNAPSHOT_CACHE_CONTROL = "public, s-maxage=10, stale-while-revalidate=60";
