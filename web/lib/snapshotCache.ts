import type { ChainKey } from "./chains";
import { fetchPoolsMarketStats, usdVolumeToOkbWei } from "./marketData";
import { isHiddenExploreToken, isImpersonationToken, publicLaunchSnapshot } from "./config";
import { readOwnerHiddenTokens } from "./moderation";
import { attachUsdPrices, readQuoteUsdPrices } from "./prices";
import { QUOTE_ASSETS } from "./quotes";
import { readLaunchpadState, readTelemetry } from "./rpc";
import { snapshotToJson, type LaunchSnapshot, type TokenSnapshot } from "./snapshotCodec";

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

  const pending = snapshotInflight.get(chainKey);
  if (pending) {
    if (cached && cached.staleUntil > now) return cached.value;
    return pending;
  }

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

  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}

export async function getTokenSnapshot(chainKey: ChainKey, address: string): Promise<TokenSnapshot> {
  // Direct token pages keep working for tokens the owner hid from public lists.
  const snapshot = publicLaunchSnapshot(await readCachedLaunchSnapshotFull(chainKey));
  // Internal pre-launch verification tokens are never served on their own token page, API, or share card.
  const found = isHiddenExploreToken(address)
    ? null
    : snapshot.tokens.find((row) => row.address.toLowerCase() === address.toLowerCase()) ?? null;
  // Tokens that impersonate OKPad are not served for trading, share cards or market data; the token page
  // shows an "unofficial token" notice instead (see lib/impersonation.ts).
  const impersonation = found !== null && isImpersonationToken(found);
  const token = impersonation ? null : found;
  return {
    chainKey,
    deployed: snapshot.deployed,
    feeRouter: snapshot.feeRouter,
    token,
    impersonation,
  };
}

export const SNAPSHOT_CACHE_CONTROL = "public, s-maxage=10, stale-while-revalidate=60";
