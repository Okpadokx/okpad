import type { ChainKey } from "./chains";
import { fetchPoolsMarketStats, usdVolumeToOkbWei } from "./marketData";
import { isHiddenExploreToken, publicLaunchSnapshot } from "./config";
import { readOwnerHiddenTokens } from "./moderation";
import { attachUsdPrices, readQuoteUsdPrices } from "./prices";
import { QUOTE_ASSETS } from "./quotes";
import { getPublicClient, readLaunchpadState, readTelemetry } from "./rpc";
import { snapshotToJson, type LaunchSnapshot, type TokenSnapshot } from "./snapshotCodec";
import { createLaunchCheck, launchedOnAny, type LaunchCheck } from "./tokenLookup";
import { ALL_SUITES } from "./suites";

const FRESH_MS = 8_000;
const STALE_MS = 60_000;

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

const snapshotCache = new Map<ChainKey, CacheEntry<LaunchSnapshot>>();
const snapshotInflight = new Map<ChainKey, Promise<LaunchSnapshot>>();

async function buildSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const [state, telemetry, quoteUsd] = await Promise.all([
    readLaunchpadState(chainKey),
    readTelemetry(chainKey),
    readQuoteUsdPrices(
      chainKey,
      QUOTE_ASSETS.filter((asset) => asset.kind === "okb" || asset.kind === "usdc"),
    ),
  ]);
  const needed = QUOTE_ASSETS.filter((asset) =>
    state.tokens.some((token) => token.quote.toLowerCase() === asset.address.toLowerCase()),
  );
  const missing = needed.filter((asset) => !(quoteUsd[asset.id] > 0) && asset.kind === "stock");
  const [extraPrices, poolStats] = await Promise.all([
    missing.length ? readQuoteUsdPrices(chainKey, missing) : Promise.resolve({}),
    fetchPoolsMarketStats(chainKey, state.tokens.map((token) => token.pool)),
  ]);
  const live = missing.length ? { ...quoteUsd, ...extraPrices } : quoteUsd;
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
  return snapshotToJson({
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
}

export async function getLaunchSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const snapshot = publicLaunchSnapshot(await readCachedLaunchSnapshotFull(chainKey));
  // Tokens the owner hid after reports (plan item 23) stay out of public lists.
  const ownerHidden = await readOwnerHiddenTokens();
  if (ownerHidden.size === 0) return snapshot;
  return { ...snapshot, tokens: snapshot.tokens.filter((t) => !ownerHidden.has(t.address.toLowerCase())) };
}

export async function readCachedLaunchSnapshotFull(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const now = Date.now();
  const cached = snapshotCache.get(chainKey);
  if (cached && cached.freshUntil > now) return cached.value;

  const task = refreshSnapshot(chainKey);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}

/** Builds a new snapshot, or joins the one already being built. */
function refreshSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const pending = snapshotInflight.get(chainKey);
  if (pending) return pending;

  const task = buildSnapshot(chainKey)
    .then((value) => {
      const stamped = Date.now();
      snapshotCache.set(chainKey, { value, freshUntil: stamped + FRESH_MS, staleUntil: stamped + STALE_MS });
      return value;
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

const FORCED_REFRESH_GAP_MS = 5_000;
let lastForcedRefresh = 0;

export async function getTokenSnapshot(chainKey: ChainKey, address: string): Promise<TokenSnapshot> {
  const { snapshot, check } = await findToken(chainKey, address);
  // A real launch that is missing from the list belongs to a suite that could not be read: an error, not "not found".
  if (!snapshot.token && !isHiddenExploreToken(address) && check !== "unknown") {
    throw new Error("Token list is incomplete right now.");
  }
  return snapshot;
}

/** Token row for one address, plus whether the address is a real launch when no row was found. */
export async function findToken(chainKey: ChainKey, address: string): Promise<{ snapshot: TokenSnapshot; check: LaunchCheck }> {
  const wanted = address.toLowerCase() as `0x${string}`;
  const pick = (full: LaunchSnapshot): TokenSnapshot => {
    // Direct token pages keep working for tokens the owner hid from public lists.
    const snapshot = publicLaunchSnapshot(full);
    return {
      chainKey,
      deployed: snapshot.deployed,
      feeRouter: snapshot.feeRouter,
      token: snapshot.tokens.find((row) => row.address.toLowerCase() === wanted) ?? null,
    };
  };
  let snapshot = pick(await readCachedLaunchSnapshotFull(chainKey));
  if (snapshot.token) return { snapshot, check: "launched" };
  // Internal pre-launch verification tokens are never served on their own token page, API, or share card.
  if (isHiddenExploreToken(address)) return { snapshot, check: "unknown" };
  const check = chainKey === "mainnet" ? await checkMainnetLaunch(wanted) : "unsure";
  if (check === "launched" && Date.now() - lastForcedRefresh > FORCED_REFRESH_GAP_MS) {
    // Launched after the cached list was built, so build a new one instead of showing "not found".
    lastForcedRefresh = Date.now();
    snapshot = pick(await refreshSnapshot(chainKey).catch(() => readCachedLaunchSnapshotFull(chainKey)));
  }
  return { snapshot, check };
}

export const SNAPSHOT_CACHE_CONTROL = "public, s-maxage=10, stale-while-revalidate=60";
