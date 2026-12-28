import {
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  type Address,
} from "viem";
import { erc20Abi, multicall3Abi } from "./abi";
import type { ChainKey } from "./chains";
import { DEPLOY_BLOCK, LP_LOCKER_ADDRESS, MULTICALL3, ZERO_ADDRESS } from "./config";
import {
  candlesFromTrades,
  computeTopHolders,
  DEAD_ADDRESS,
  mergeTrades,
  parseMultiPoolsResponse,
  parseOhlcvResponse,
  parseTradesResponse,
  type MarketTrade,
  type OhlcvCandle,
  type PoolMarketStats,
  type Timeframe,
  type TokenHolder,
} from "./marketDataParsers";
import { getPublicClient, priceFromSwap, readSwapHistory, type TokenRow, type TradeTapeItem } from "./rpc";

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
  updatedAt: number;
};

const GT_BASE = "https://api.geckoterminal.com/api/v2/networks/x-layer";
const GT_HEADERS = {
  Accept: "application/json;version=20230302",
  "User-Agent": "okpad-web/1.0",
};
const FETCH_TIMEOUT_MS = 6_000;
const STATS_FRESH_MS = 30_000;
const STATS_STALE_MS = 180_000;
const DETAIL_FRESH_MS = 20_000;
const DETAIL_STALE_MS = 180_000;
const HOLDERS_FRESH_MS = 30_000;
const HOLDERS_STALE_MS = 180_000;
const LOG_CHUNK_SIZE = 100n;
const MAX_HOLDER_LOG_CHUNKS = 10;

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

const statsCache = new Map<string, CacheEntry<Record<string, PoolMarketStats>>>();
const statsInflight = new Map<string, Promise<Record<string, PoolMarketStats>>>();
const ohlcvCache = new Map<string, CacheEntry<OhlcvCandle[]>>();
const ohlcvInflight = new Map<string, Promise<OhlcvCandle[]>>();
const tradesCache = new Map<string, CacheEntry<MarketTrade[]>>();
const tradesInflight = new Map<string, Promise<MarketTrade[]>>();
const holdersCache = new Map<string, CacheEntry<{ holders: TokenHolder[]; top10Pct: number }>>();
const holdersInflight = new Map<string, Promise<{ holders: TokenHolder[]; top10Pct: number }>>();
const launchBlockCache = new Map<string, bigint>();

function timeframeGtPath(tf: Timeframe): string {
  switch (tf) {
    case "15m":
      return "minute?aggregate=15&limit=96";
    case "1h":
      return "hour?aggregate=1&limit=72";
    case "4h":
      return "hour?aggregate=4&limit=72";
    case "1d":
      return "day?aggregate=1&limit=60";
  }
}

export function onchainSwapToMarketTrade(token: TokenRow, swap: TradeTapeItem): MarketTrade {
  const quoteDecimals = token.quoteDecimals || 18;
  const tokenDecimals = token.tokenDecimals || 18;
  const quoteAmount = Number(swap.okb) / 10 ** quoteDecimals;
  const tokenAmount = Number(swap.tokens) / 10 ** tokenDecimals;
  const quoteUsd = token.quoteUsd > 0 ? token.quoteUsd : 0;
  const volumeUsd = quoteUsd > 0 && Number.isFinite(quoteAmount) ? quoteAmount * quoteUsd : 0;
  const priceQuote = Number(priceFromSwap(token, swap)) / 10 ** quoteDecimals;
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

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: GT_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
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
        cache.set(key, { value: result, freshUntil: stamped + freshMs, staleUntil: stamped + staleMs });
        return result;
      }
      if (cached && cached.staleUntil > Date.now()) return cached.value;
      return fallback;
    })
    .catch(() => {
      if (cached && cached.staleUntil > Date.now()) return cached.value;
      return fallback;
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

export async function fetchPoolsMarketStats(
  chainKey: ChainKey,
  pools: Address[],
): Promise<Record<string, PoolMarketStats>> {
  if (chainKey !== "mainnet" || pools.length === 0) return {};
  const normalized = [...new Set(pools.map((p) => p.toLowerCase()).filter((p) => isAddress(p)))].sort();
  if (normalized.length === 0) return {};
  const cacheKey = `${chainKey}:${normalized.join(",")}`;
  return cachedFetch(
    cacheKey,
    statsCache,
    statsInflight,
    STATS_FRESH_MS,
    STATS_STALE_MS,
    async () => {
      const merged: Record<string, PoolMarketStats> = {};
      let anyOk = false;
      for (let i = 0; i < normalized.length; i += 30) {
        const batch = normalized.slice(i, i + 30);
        const json = await fetchJson(`${GT_BASE}/pools/multi/${batch.join(",")}`);
        if (json) {
          anyOk = true;
          Object.assign(merged, parseMultiPoolsResponse(json));
        }
      }
      return anyOk ? merged : null;
    },
    {},
  );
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

async function findLaunchBlock(
  chainKey: ChainKey,
  createdAtSec: bigint,
  latestBlock: bigint,
): Promise<bigint> {
  if (createdAtSec <= 0n) return DEPLOY_BLOCK;
  const cacheKey = `${chainKey}:${createdAtSec.toString()}`;
  const cached = launchBlockCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const client = getPublicClient(chainKey);
  let low = DEPLOY_BLOCK > latestBlock ? 0n : DEPLOY_BLOCK;
  let high = latestBlock;
  let best = low;

  for (let i = 0; i < 16 && low <= high; i += 1) {
    const mid = (low + high) / 2n;
    try {
      const block = await client.getBlock({ blockNumber: mid });
      if (block.timestamp >= createdAtSec) {
        best = mid;
        if (mid === 0n) break;
        high = mid - 1n;
      } else {
        low = mid + 1n;
      }
    } catch {
      break;
    }
  }
  launchBlockCache.set(cacheKey, best);
  return best;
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
): Promise<{ holders: TokenHolder[]; top10Pct: number }> {
  const key = `${chainKey}:${token.address.toLowerCase()}`;
  return cachedFetch(
    key,
    holdersCache,
    holdersInflight,
    HOLDERS_FRESH_MS,
    HOLDERS_STALE_MS,
    async () => {
      const client = getPublicClient(chainKey);
      const latest = await client.getBlockNumber();
      const launchBlock = await findLaunchBlock(chainKey, token.createdAt, latest);
      const chunks = buildScanChunks(launchBlock, latest, tradeBlocks);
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
      addCandidate(LP_LOCKER_ADDRESS);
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
              .catch(() => []),
          ),
        );
        for (const logs of logBatches) {
          for (const raw of logs as Array<{ args?: { from?: Address; to?: Address } }>) {
            addCandidate(raw.args?.from);
            addCandidate(raw.args?.to);
          }
        }
      }

      const addresses = [...candidateMap.values()];
      if (addresses.length === 0) return { holders: [], top10Pct: 0 };

      const calls = addresses.map((address) => ({
        target: token.address,
        allowFailure: true,
        callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [address] }),
      }));

      const mcRows = (await client
        .readContract({
          address: MULTICALL3,
          abi: multicall3Abi,
          functionName: "aggregate3",
          args: [calls],
        })
        .catch(() => [])) as Array<{ success: boolean; returnData: `0x${string}` }>;

      const balances: Array<{ address: Address; balance: bigint }> = [];
      mcRows.forEach((row, idx) => {
        if (!row?.success || !row.returnData || row.returnData === "0x") return;
        try {
          const balance = decodeFunctionResult({
            abi: erc20Abi,
            functionName: "balanceOf",
            data: row.returnData,
          }) as bigint;
          if (balance > 0n) balances.push({ address: addresses[idx], balance });
        } catch {
          /* skip unreadable balance */
        }
      });

      return computeTopHolders(balances, token.totalSupply, {
        pool: token.pool,
        creator: token.creator,
        feeRecipient: token.feeRecipient,
        lpLocker: LP_LOCKER_ADDRESS,
      });
    },
    { holders: [], top10Pct: 0 },
  );
}

export async function getTokenMarketData(
  chainKey: ChainKey,
  token: TokenRow,
  timeframe: Timeframe = "1h",
): Promise<TokenMarketPayload> {
  const [statsMap, onchainSwaps, gtTrades] = await Promise.all([
    fetchPoolsMarketStats(chainKey, [token.pool]),
    readSwapHistory(chainKey, [token]).catch(() => []),
    fetchPoolTrades(chainKey, token.pool, token.address, token.quoteSymbol),
  ]);

  const gtOhlcv = await fetchPoolOhlcv(chainKey, token.pool, timeframe);
  const onchainMarketTrades = onchainSwaps.map((swap) => onchainSwapToMarketTrade(token, swap));
  const trades = mergeTrades(gtTrades, onchainMarketTrades);
  const ohlcv = gtOhlcv.length > 0 ? gtOhlcv : candlesFromTrades(trades, timeframe);

  const extraCandidates = trades.map((t) => t.trader).filter((a) => a.toLowerCase() !== ZERO_ADDRESS);
  const tradeBlocks = trades.map((t) => t.blockNumber).filter((b) => b > 0);
  const { holders, top10Pct } = await readTokenHoldersFull(chainKey, token, extraCandidates, tradeBlocks);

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
    holders,
    top10Pct,
    updatedAt: Math.floor(Date.now() / 1000),
  };
}
