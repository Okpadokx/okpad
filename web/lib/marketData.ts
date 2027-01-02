import {
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  type Address,
} from "viem";
import { erc20Abi } from "./abi";
import type { ChainKey } from "./chains";
import { ZERO_ADDRESS } from "./config";
import {
  DEFAULT_TIMEFRAME,
  computeTopHolders,
  coversBlocks,
  coversSupply,
  DEAD_ADDRESS,
  mergeTrades,
  parseMultiPoolsResponse,
  parseOhlcvResponse,
  parseTradesResponse,
  resolveOhlcv,
  timeframeGtPath,
  type MarketTrade,
  type OhlcvCandle,
  type PoolMarketStats,
  type Timeframe,
  type TokenHolder,
} from "./marketDataParsers";
import { getPublicClient, multicall, price18FromSwap, readSwapHistory, type TokenRow, type TradeTapeItem } from "./rpc";
import { SlidingWindowIpRateLimiter } from "./rpcGuard";
import { CURRENT_SUITE, findSuite, type ProtocolSuite } from "./suites";
import { trimCache } from "./trimCache";

export {
  candlesFromTrades,
  computeTopHolders,
  DEAD_ADDRESS,
  labelHolder,
  mergeTrades,
  parseMultiPoolsResponse,
  parseOhlcvResponse,
  parseTimeframe,
  parseTradesResponse,
  resolveOhlcv,
  isSparseOhlcv,
  timeframeGtPath,
  timeframeSeconds,
  TIMEFRAMES,
  DEFAULT_TIMEFRAME,
  usdVolumeToOkbWei,
  type HolderLabel,
  type MarketTrade,
  type OhlcvCandle,
  type PoolMarketStats,
  type Timeframe,
  type TokenHolder,
} from "./marketDataParsers";

export type TokenMarketPayload = {
  chainKey: ChainKey;
  token: Address;
  pool: Address;
  timeframe: Timeframe;
  stats: PoolMarketStats | null;
  ohlcv: OhlcvCandle[];
  trades: MarketTrade[];
  holders: TokenHolder[];
  top10Pct: number;
  /** Wallets with a balance, without the pool, the locker and burn addresses. */
  holderCount: number;
  /** False when only part of the transfer history was read, so there can be more holders than counted. */
  holderCountComplete: boolean;
  updatedAt: number;
};

const GT_BASE = "https://api.geckoterminal.com/api/v2/networks/x-layer";
const GT_HEADERS = {
  Accept: "application/json;version=20230302",
  "User-Agent": "okpad-web/1.0",
};
const FETCH_TIMEOUT_MS = 3_000;
const STATS_FRESH_MS = 30_000;
/** Figures for 24 hours stay useful for a while when GeckoTerminal is down or busy. */
const STATS_KEEP_MS = 30 * 60_000;
const POOLS_PER_CALL = 30;
const MAX_POOL_CALLS = 3;
const MAX_POOL_STATS = 20_000;
const DETAIL_FRESH_MS = 20_000;
const DETAIL_STALE_MS = 180_000;
const HOLDERS_FRESH_MS = 30_000;
const HOLDERS_STALE_MS = 180_000;
const PAYLOAD_FRESH_MS = 15_000;
const PAYLOAD_STALE_MS = 120_000;
const LOG_CHUNK_SIZE = 100n;
const MAX_HOLDER_LOG_CHUNKS = 10;
const MAX_HOLDER_READS = 1_500;

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

/** Last answer for each pool. `stats` is null when GeckoTerminal does not list the pool. */
const poolStats = new Map<string, { stats: PoolMarketStats | null; at: number }>();
const poolStatsInflight = new Map<string, Promise<void>>();
const ohlcvCache = new Map<string, CacheEntry<OhlcvCandle[]>>();
const ohlcvInflight = new Map<string, Promise<OhlcvCandle[]>>();
const tradesCache = new Map<string, CacheEntry<MarketTrade[]>>();
const tradesInflight = new Map<string, Promise<MarketTrade[]>>();
type HolderSummary = Pick<TokenMarketPayload, "holders" | "top10Pct" | "holderCount" | "holderCountComplete">;
const holdersCache = new Map<string, CacheEntry<HolderSummary>>();
const holdersInflight = new Map<string, Promise<HolderSummary>>();
const payloadCache = new Map<string, CacheEntry<TokenMarketPayload>>();
const payloadInflight = new Map<string, Promise<TokenMarketPayload>>();
const launchBlockCache = new Map<string, bigint>();
const launchBlockInflight = new Map<string, Promise<bigint>>();

export function onchainSwapToMarketTrade(token: TokenRow, swap: TradeTapeItem): MarketTrade {
  const quoteDecimals = token.quoteDecimals ?? 18;
  const tokenDecimals = token.tokenDecimals ?? 18;
  const quoteAmount = Number(swap.okb) / 10 ** quoteDecimals;
  const tokenAmount = Number(swap.tokens) / 10 ** tokenDecimals;
  const quoteUsd = token.quoteUsd > 0 ? token.quoteUsd : 0;
  const volumeUsd = quoteUsd > 0 && Number.isFinite(quoteAmount) ? quoteAmount * quoteUsd : 0;
  const priceQuote = Number(price18FromSwap(token, swap)) / 1e18;
  const priceUsd =
    quoteUsd > 0 && Number.isFinite(priceQuote) && priceQuote > 0
      ? priceQuote * quoteUsd
      : tokenAmount > 0 && volumeUsd > 0
        ? volumeUsd / tokenAmount
        : token.priceUsd;
  return {
    txHash: swap.txHash,
    kind: swap.kind,
    trader: swap.trader,
    tokenAmount: Number.isFinite(tokenAmount) ? Math.max(0, tokenAmount) : 0,
    quoteAmount: Number.isFinite(quoteAmount) ? Math.max(0, quoteAmount) : 0,
    quoteSymbol: token.quoteSymbol || "OKB",
    volumeUsd: Number.isFinite(volumeUsd) ? Math.max(0, volumeUsd) : 0,
    priceUsd: Number.isFinite(priceUsd) ? Math.max(0, priceUsd) : 0,
    blockNumber: Number(swap.blockNumber),
    timestamp: swap.timestamp || 0,
    source: "onchain",
  };
}

/** After "too many requests" GeckoTerminal is left alone for a while; asking again only extends the block. */
const GT_COOLDOWN_MS = 20_000;
let gtPausedUntil = 0;

/**
 * GeckoTerminal's free tier allows about 30 requests a minute for one address. All callers share this
 * budget, so opening thousands of token pages cannot get the whole site blocked there.
 */
const gtBudget = new SlidingWindowIpRateLimiter(25, 60_000, 1);

async function fetchJson(url: string): Promise<unknown | null> {
  if (Date.now() < gtPausedUntil || !gtBudget.allow("all").allowed) return null;
  try {
    const res = await fetch(url, {
      headers: GT_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.status === 429) gtPausedUntil = Date.now() + GT_COOLDOWN_MS;
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function cachedFetch<T>(
  key: string,
  cache: Map<string, CacheEntry<T>>,
  inflight: Map<string, Promise<T>>,
  freshMs: number,
  staleMs: number,
  loader: () => Promise<T | null>,
  fallback: T,
): Promise<T> {
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.freshUntil > now) return cached.value;

  const pending = inflight.get(key);
  if (pending) {
    if (cached && cached.staleUntil > now) return cached.value;
    return pending;
  }

  const task = loader()
    .then((result) => {
      if (result !== null) {
        const stamped = Date.now();
        trimCache(cache, stamped);
        cache.set(key, { value: result, freshUntil: stamped + freshMs, staleUntil: stamped + staleMs });
        return result;
      }
      // Old data is better than an empty chart while the source is down or our budget is used up.
      return cached ? cached.value : fallback;
    })
    .catch(() => {
      return cached ? cached.value : fallback;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, task);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}

/**
 * 24 hour figures by pool. Pools are asked for in the order given, a few calls at a time, so with thousands
 * of tokens the later ones follow on the next refreshes. Pools without an answer yet are left out.
 */
export async function fetchPoolsMarketStats(
  chainKey: ChainKey,
  pools: readonly Address[],
): Promise<Record<string, PoolMarketStats>> {
  if (chainKey !== "mainnet" || pools.length === 0) return {};
  const wanted = [...new Set(pools.map((p) => p.toLowerCase()).filter((p) => isAddress(p)))];
  const now = Date.now();
  const due = wanted.filter((pool) => (poolStats.get(pool)?.at ?? 0) + STATS_FRESH_MS <= now);
  const waiting: Promise<void>[] = [];
  const fresh = due.filter((pool) => {
    const pending = poolStatsInflight.get(pool);
    if (pending) waiting.push(pending);
    return !pending;
  });
  for (let i = 0; i < fresh.length && i < POOLS_PER_CALL * MAX_POOL_CALLS; i += POOLS_PER_CALL) {
    const batch = fresh.slice(i, i + POOLS_PER_CALL);
    const task = readPoolStats(batch).finally(() => {
      for (const pool of batch) poolStatsInflight.delete(pool);
    });
    for (const pool of batch) poolStatsInflight.set(pool, task);
    waiting.push(task);
  }
  await Promise.all(waiting);
  const out: Record<string, PoolMarketStats> = {};
  for (const pool of wanted) {
    const entry = poolStats.get(pool);
    if (entry?.stats && entry.at + STATS_KEEP_MS > Date.now()) out[pool] = entry.stats;
  }
  return out;
}

/** When a pool was last asked for, so callers can put the ones that waited longest first. */
export function poolStatsReadAt(pool: string): number {
  return poolStats.get(pool.toLowerCase())?.at ?? 0;
}

async function readPoolStats(batch: string[]): Promise<void> {
  const json = await fetchJson(`${GT_BASE}/pools/multi/${batch.join(",")}`);
  if (!json) return;
  const parsed = parseMultiPoolsResponse(json);
  const at = Date.now();
  for (const pool of batch) {
    poolStats.delete(pool);
    poolStats.set(pool, { stats: parsed[pool] ?? null, at });
  }
  while (poolStats.size > MAX_POOL_STATS) poolStats.delete(poolStats.keys().next().value!);
}

export async function fetchPoolOhlcv(
  chainKey: ChainKey,
  pool: Address,
  timeframe: Timeframe,
): Promise<OhlcvCandle[]> {
  if (chainKey !== "mainnet" || !isAddress(pool)) return [];
  const lower = pool.toLowerCase();
  const key = `${chainKey}:${lower}:${timeframe}`;
  return cachedFetch(
    key,
    ohlcvCache,
    ohlcvInflight,
    DETAIL_FRESH_MS,
    DETAIL_STALE_MS,
    async () => {
      const json = await fetchJson(`${GT_BASE}/pools/${lower}/ohlcv/${timeframeGtPath(timeframe)}`);
      if (!json) return null;
      return parseOhlcvResponse(json);
    },
    [],
  );
}

export async function fetchPoolTrades(
  chainKey: ChainKey,
  pool: Address,
  tokenAddress: Address,
  quoteSymbol: string,
): Promise<MarketTrade[]> {
  if (chainKey !== "mainnet" || !isAddress(pool)) return [];
  const lower = pool.toLowerCase();
  const key = `${chainKey}:${lower}:trades`;
  return cachedFetch(
    key,
    tradesCache,
    tradesInflight,
    DETAIL_FRESH_MS,
    DETAIL_STALE_MS,
    async () => {
      const json = await fetchJson(`${GT_BASE}/pools/${lower}/trades`);
      if (!json) return null;
      return parseTradesResponse(json, tokenAddress, quoteSymbol);
    },
    [],
  );
}

function marketSuite(token: TokenRow): ProtocolSuite {
  return findSuite(token.factory) ?? CURRENT_SUITE;
}

async function findLaunchBlock(
  chainKey: ChainKey,
  deployBlock: bigint,
  createdAtSec: bigint,
  latestBlock: bigint,
): Promise<bigint> {
  if (createdAtSec <= 0n) return deployBlock;
  const cacheKey = `${chainKey}:${deployBlock}:${createdAtSec.toString()}`;
  const cached = launchBlockCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const pending = launchBlockInflight.get(cacheKey);
  if (pending) return pending;

  const task = (async (): Promise<bigint> => {
    const client = getPublicClient(chainKey);
    let low = deployBlock > latestBlock ? 0n : deployBlock;
    let high = latestBlock;
    let best = low;

    // Step 1: Fetch boundary timestamps in parallel and interpolate the target block
    try {
      const [lowBlk, highBlk] = await Promise.all([
        client.getBlock({ blockNumber: low }),
        client.getBlock({ blockNumber: high }),
      ]);
      if (lowBlk.timestamp >= createdAtSec) {
        launchBlockCache.set(cacheKey, low);
        return low;
      }
      if (highBlk.timestamp <= createdAtSec) {
        launchBlockCache.set(cacheKey, high);
        return high;
      }
      const dt = highBlk.timestamp - lowBlk.timestamp;
      if (dt > 0n && high > low) {
        const est = low + ((createdAtSec - lowBlk.timestamp) * (high - low)) / dt;
        const margin = 4_000n;
        const p1 = est > low + margin ? est - margin : low + 1n;
        const p2 = est > low && est < high ? est : (low + high) / 2n;
        const p3 = est + margin < high ? est + margin : high - 1n;
        const probes = [...new Set([p1, p2, p3])].filter((b) => b > low && b < high).sort((a, b) => (a < b ? -1 : 1));
        if (probes.length > 0) {
          const results = await Promise.all(
            probes.map((bn) => client.getBlock({ blockNumber: bn }).then((b) => ({ bn, ts: b.timestamp })).catch(() => null)),
          );
          for (const item of results) {
            if (!item) continue;
            if (item.ts >= createdAtSec) {
              best = item.bn;
              if (item.bn < high) high = item.bn - 1n;
            } else if (item.bn > low) {
              low = item.bn + 1n;
            }
          }
        }
      }
    } catch {
      /* fall through to k-ary search */
    }

    // Step 2: Parallel 4-way k-ary search converges in <= 4 rounds instead of 16 sequential calls
    const PROBES_PER_ROUND = 4;
    for (let round = 0; round < 5 && high - low > 15n; round += 1) {
      const span = high - low;
      const step = span / BigInt(PROBES_PER_ROUND + 1);
      if (step <= 0n) break;
      const probeNums: bigint[] = [];
      for (let k = 1; k <= PROBES_PER_ROUND; k += 1) {
        const bn = low + step * BigInt(k);
        if (bn > low && bn < high) probeNums.push(bn);
      }
      if (probeNums.length === 0) break;
      const blocks = await Promise.all(
        probeNums.map((bn) => client.getBlock({ blockNumber: bn }).then((b) => ({ bn, ts: b.timestamp })).catch(() => null)),
      );
      let progressed = false;
      for (const item of blocks) {
        if (!item) continue;
        progressed = true;
        if (item.ts >= createdAtSec) {
          best = item.bn;
          if (item.bn - 1n < high) high = item.bn - 1n;
        } else if (item.bn + 1n > low) {
          low = item.bn + 1n;
        }
      }
      if (!progressed) break;
    }

    launchBlockCache.set(cacheKey, best);
    return best;
  })().finally(() => {
    launchBlockInflight.delete(cacheKey);
  });

  launchBlockInflight.set(cacheKey, task);
  return task;
}

function buildScanChunks(
  launchBlock: bigint,
  latestBlock: bigint,
  tradeBlocks: number[],
): Array<{ from: bigint; to: bigint }> {
  const ranges: Array<{ from: bigint; to: bigint }> = [];
  const addWindow = (start: bigint, end: bigint) => {
    const clampedStart = start < 0n ? 0n : start;
    const clampedEnd = end > latestBlock ? latestBlock : end;
    if (clampedStart > clampedEnd) return;
    let cursor = clampedStart;
    while (cursor <= clampedEnd && ranges.length < MAX_HOLDER_LOG_CHUNKS) {
      const chunkEnd = cursor + LOG_CHUNK_SIZE - 1n > clampedEnd ? clampedEnd : cursor + LOG_CHUNK_SIZE - 1n;
      const overlaps = ranges.some((r) => cursor >= r.from && chunkEnd <= r.to);
      if (!overlaps) {
        ranges.push({ from: cursor, to: chunkEnd });
      }
      cursor = chunkEnd + 1n;
    }
  };

  const launchStart = launchBlock > 5n ? launchBlock - 5n : 0n;
  addWindow(launchStart, launchStart + 199n);

  const recentStart = latestBlock > 399n ? latestBlock - 399n : 0n;
  addWindow(recentStart, latestBlock);

  const uniqueBuckets = [...new Set(tradeBlocks.filter((b) => b > 0).map((b) => Math.floor(b / 100) * 100))].sort(
    (a, b) => b - a,
  );
  for (const bucket of uniqueBuckets) {
    if (ranges.length >= MAX_HOLDER_LOG_CHUNKS) break;
    const start = BigInt(bucket);
    addWindow(start, start + 99n);
  }

  return ranges;
}

export async function readTokenHoldersFull(
  chainKey: ChainKey,
  token: TokenRow,
  extraCandidates: Address[] = [],
  tradeBlocks: number[] = [],
  precomputed?: { latestBlock: bigint; launchBlock: bigint },
): Promise<HolderSummary> {
  const key = `${chainKey}:${token.address.toLowerCase()}`;
  return cachedFetch(
    key,
    holdersCache,
    holdersInflight,
    HOLDERS_FRESH_MS,
    HOLDERS_STALE_MS,
    async () => {
      const client = getPublicClient(chainKey);
      const latest = precomputed?.latestBlock ?? (await client.getBlockNumber());
      const launchBlock = precomputed?.launchBlock ?? (await findLaunchBlock(chainKey, marketSuite(token).deployBlock, token.createdAt, latest));
      const chunks = buildScanChunks(launchBlock, latest, tradeBlocks);
      let complete = coversBlocks(chunks, launchBlock, latest);
      const transferEvent = erc20Abi.find((x) => x.type === "event" && x.name === "Transfer");

      const candidateMap = new Map<string, Address>();
      const addCandidate = (addr?: string | null) => {
        if (!addr || !isAddress(addr)) return;
        const lower = addr.toLowerCase();
        if (lower === ZERO_ADDRESS) return;
        if (!candidateMap.has(lower)) candidateMap.set(lower, addr as Address);
      };

      addCandidate(token.pool);
      addCandidate(token.creator);
      addCandidate(token.feeRecipient);
      addCandidate(marketSuite(token).lpLocker);
      addCandidate(DEAD_ADDRESS);
      for (const extra of extraCandidates) addCandidate(extra);

      if (transferEvent) {
        const logBatches = await Promise.all(
          chunks.map((chunk) =>
            client
              .getLogs({
                address: token.address,
                event: transferEvent as never,
                fromBlock: chunk.from,
                toBlock: chunk.to,
              })
              .catch(() => {
                complete = false;
                return [];
              }),
          ),
        );
        for (const logs of logBatches) {
          for (const raw of logs as Array<{ args?: { from?: Address; to?: Address } }>) {
            addCandidate(raw.args?.from);
            addCandidate(raw.args?.to);
          }
        }
      }

      // A token spammed to thousands of wallets still costs a fixed number of reads.
      if (candidateMap.size > MAX_HOLDER_READS) complete = false;
      const addresses = [...candidateMap.values()].slice(0, MAX_HOLDER_READS);
      if (addresses.length === 0) return { holders: [], top10Pct: 0, holderCount: 0, holderCountComplete: false };

      const calls = addresses.map((address) => ({
        target: token.address,
        callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [address] }),
      }));

      const mcRows = await multicall(client, calls);

      const balances: Array<{ address: Address; balance: bigint }> = [];
      let balancesRead = true;
      mcRows.forEach((row, idx) => {
        if (!row?.success || !row.returnData || row.returnData === "0x") {
          balancesRead = false;
          return;
        }
        try {
          const balance = decodeFunctionResult({
            abi: erc20Abi,
            functionName: "balanceOf",
            data: row.returnData,
          }) as bigint;
          if (balance > 0n) balances.push({ address: addresses[idx], balance });
        } catch {
          balancesRead = false;
        }
      });

      const summary = computeTopHolders(balances, token.totalSupply, {
        pool: token.pool,
        creator: token.creator,
        feeRecipient: token.feeRecipient,
        lpLocker: marketSuite(token).lpLocker,
      });
      // A finished scan counts only when every balance read succeeded, unless the balances already add up to the supply.
      return { ...summary, holderCountComplete: coversSupply(balances, token.totalSupply) || (complete && balancesRead) };
    },
    { holders: [], top10Pct: 0, holderCount: 0, holderCountComplete: false },
  );
}

/** New market reads one server instance starts per minute, for all visitors together. */
const marketBudget = new SlidingWindowIpRateLimiter(90, 60_000, 1);

async function buildTokenMarketData(
  chainKey: ChainKey,
  token: TokenRow,
  timeframe: Timeframe,
): Promise<TokenMarketPayload> {
  const client = getPublicClient(chainKey);
  // Kick off latestBlock + launchBlock resolution in parallel with market stats, swaps, trades, and OHLCV
  const launchBlockPrep = client
    .getBlockNumber()
    .then(async (latestBlock) => ({
      latestBlock,
      launchBlock: await findLaunchBlock(chainKey, marketSuite(token).deployBlock, token.createdAt, latestBlock),
    }))
    .catch(() => undefined);

  const [statsMap, onchainSwaps, gtTrades, gtOhlcv, precomputed] = await Promise.all([
    fetchPoolsMarketStats(chainKey, [token.pool]),
    readSwapHistory(chainKey, [token]).catch(() => []),
    fetchPoolTrades(chainKey, token.pool, token.address, token.quoteSymbol),
    fetchPoolOhlcv(chainKey, token.pool, timeframe),
    launchBlockPrep,
  ]);

  const onchainMarketTrades = onchainSwaps.map((swap) => onchainSwapToMarketTrade(token, swap));
  const trades = mergeTrades(gtTrades, onchainMarketTrades);
  const ohlcv = resolveOhlcv(gtOhlcv, trades, timeframe);

  const extraCandidates = trades.map((t) => t.trader).filter((a) => a.toLowerCase() !== ZERO_ADDRESS);
  const tradeBlocks = trades.map((t) => t.blockNumber).filter((b) => b > 0);
  const holderSummary = await readTokenHoldersFull(chainKey, token, extraCandidates, tradeBlocks, precomputed);

  const poolKey = token.pool.toLowerCase();
  const stats: PoolMarketStats | null =
    statsMap[poolKey] ||
    (token.volume24hUsd > 0
      ? {
          pool: poolKey,
          volume24hUsd: token.volume24hUsd,
          priceChange24hPct: token.priceChange24hPct,
          txns24h: token.txns24h,
          priceUsd: token.priceUsd,
          source: "geckoterminal",
        }
      : null);

  return {
    chainKey,
    token: token.address,
    pool: token.pool,
    timeframe,
    stats,
    ohlcv,
    trades: trades.slice(0, 50),
    ...holderSummary,
    updatedAt: Math.floor(Date.now() / 1000),
  };
}

export async function getTokenMarketData(
  chainKey: ChainKey,
  token: TokenRow,
  timeframe: Timeframe = DEFAULT_TIMEFRAME,
): Promise<TokenMarketPayload> {
  const key = `${chainKey}:${token.address.toLowerCase()}:${timeframe}`;
  const now = Date.now();
  const cached = payloadCache.get(key);
  if (cached && cached.freshUntil > now) return cached.value;

  const pending = payloadInflight.get(key);
  if (pending) {
    if (cached && cached.staleUntil > now) return cached.value;
    return pending;
  }

  // A cold token page costs about 14 chain reads. Under a flood of different tokens, answer from what is known.
  if (!marketBudget.allow("all").allowed) {
    if (cached) return cached.value;
    throw new Error("Market data is busy right now");
  }

  const task = buildTokenMarketData(chainKey, token, timeframe)
    .then((value) => {
      const stamped = Date.now();
      trimCache(payloadCache, stamped);
      payloadCache.set(key, {
        value,
        freshUntil: stamped + PAYLOAD_FRESH_MS,
        staleUntil: stamped + PAYLOAD_STALE_MS,
      });
      return value;
    })
    .finally(() => {
      payloadInflight.delete(key);
    });

  payloadInflight.set(key, task);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}
