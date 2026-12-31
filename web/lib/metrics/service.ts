import {
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  toEventSelector,
  type Abi,
  type Address,
} from "viem";
import { CHAINS, type ChainKey } from "../chains.ts";
import {
  BUYBACK_BPS,
  CREATOR_BPS,
  DEPLOY_BLOCK,
  POOL_FEE,
  TREASURY_BPS,
  ZERO_ADDRESS,
  contractsReady,
  isHiddenExploreToken,
} from "../config.ts";
import { payoutPoolOf } from "../holderPools.ts";
import { readQuoteUsdPrices } from "../prices.ts";
import { QUOTE_ASSETS, quoteByAddress } from "../quotes.ts";
import { ALL_SUITES, CURRENT_SUITE, suiteContractsLabel, type ProtocolSuite } from "../suites.ts";
import {
  metricsDividendFactoryAbi,
  metricsDividendPoolAbi,
  metricsErc20Abi,
  metricsFactoryAbi,
  metricsFeeRouterAbi,
  metricsV3PoolAbi,
} from "./abis.ts";
import { noteOfficialToken } from "../impersonation.ts";
import { computeMetricsResponse } from "./aggregate.ts";
import { getMetricsCheckpointStore, type SwapRollup } from "./checkpointStore.ts";
import {
  MetricsRpcClient,
  metricsRpcUrlsFor,
  scanLogsAdaptive,
  type RawRpcLog,
} from "./rpcClient.ts";
import type {
  DecodedBuybackEvent,
  DecodedDividendEvent,
  DecodedFeeRoutedEvent,
  DecodedLaunchFeeEvent,
  DecodedSwapEvent,
  DividendPoolSnapshot,
  IndexedMetricsEvents,
  MetricsResponse,
  OnChainProtocolState,
  QuoteMeta,
  TokenMetricsInfo,
} from "./types.ts";

export const METRICS_CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=120";
const METRICS_FRESH_MS = 30_000;
const METRICS_STALE_MS = 180_000;
const DEFAULT_SCAN_BUDGET_MS = Number(process.env.METRICS_SCAN_BUDGET_MS || 7_500);
const DEFAULT_LOG_CHUNK_SIZE = BigInt(Math.max(10, Number(process.env.METRICS_LOG_CHUNK_SIZE || 100)));
const DEFAULT_SCAN_CONCURRENCY = 6;
const DEAD_ADDRESS = "0x000000000000000000000000000000000000dEaD" as const;
const MAX_BLOCK_TS_CACHE = 4_000;
const EVENT_TOPICS = [metricsFactoryAbi, metricsFeeRouterAbi, metricsV3PoolAbi, metricsDividendPoolAbi].flatMap((abi) =>
  (abi as Abi).flatMap((item) => (item.type === "event" ? [toEventSelector(item)] : [])),
);
/** The checkpoint can be large, and the shared store counts every write. */
const KV_SAVE_GAP_MS = 2 * 60_000;
/** Last save by scope key. */
const lastKvSave = new Map<string, number>();
/** A node that reports an absurd count must not make the site ask for millions of tokens. */
const MAX_METRICS_TOKENS = 50_000;
/** After a failed build the last figures are kept and the chain gets a rest, instead of a retry per request. */
const METRICS_RETRY_MS = 15_000;
/** Full figures this recent are better than new ones that leave out one set of contracts. */
const METRICS_LAST_FULL_MS = 15 * 60_000;
let metricsRetryAfter = 0;

type ResponseCacheEntry = {
  value: MetricsResponse;
  freshUntil: number;
  staleUntil: number;
};

type EventCacheState = {
  scopeKey: string;
  oldestScanned: bigint;
  newestScanned: bigint;
  completeHistory: boolean;
  feeRouted: Map<string, DecodedFeeRoutedEvent>;
  swaps: Map<string, DecodedSwapEvent>;
  buybacks: Map<string, DecodedBuybackEvent>;
  launchFeeUpdates: Map<string, DecodedLaunchFeeEvent>;
  dividendEvents: Map<string, DecodedDividendEvent>;
  swapRollups: SwapRollup[];
};

const responseCache = new Map<ChainKey, ResponseCacheEntry>();
const responseInflight = new Map<ChainKey, Promise<MetricsResponse>>();
/** Events by scope key, so each set of contracts keeps its own history. */
const eventCacheByScope = new Map<string, EventCacheState>();
const blockTsCache = new Map<string, number>();

export function resetMetricsCaches(): void {
  responseCache.clear();
  responseInflight.clear();
  eventCacheByScope.clear();
  metricsRetryAfter = 0;
  lastKvSave.clear();
  blockTsCache.clear();
}

function decodeRow<T>(
  row: { success: boolean; returnData: `0x${string}` } | undefined,
  abi: Abi,
  functionName: string,
): T | null {
  if (!row?.success || !row.returnData || row.returnData === "0x") return null;
  try {
    return decodeFunctionResult({
      abi,
      functionName,
      data: row.returnData,
    }) as T;
  } catch {
    return null;
  }
}

async function resolveBlockTimestamps(
  client: MetricsRpcClient,
  chainKey: ChainKey,
  blockNumbers: bigint[],
  latestBlock: bigint,
  latestTimestamp: number,
): Promise<Map<bigint, number>> {
  const result = new Map<bigint, number>();
  const missing: bigint[] = [];
  for (const bn of blockNumbers) {
    if (result.has(bn)) continue;
    if (bn === latestBlock) {
      result.set(bn, latestTimestamp);
      continue;
    }
    const key = `${chainKey}:${bn.toString()}`;
    const cached = blockTsCache.get(key);
    if (cached !== undefined) {
      result.set(bn, cached);
    } else {
      missing.push(bn);
    }
  }

  let cursor = 0;
  const concurrency = Math.min(4, missing.length);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < missing.length) {
        const bn = missing[cursor++]!;
        let ts = 0;
        try {
          ts = await client.getBlockTimestamp(bn);
        } catch {
          ts = 0;
        }
        if (ts <= 0 && latestTimestamp > 0) {
          // Fallback: X Layer runs at 1s/block
          const diff = Number(latestBlock - bn);
          ts = Math.max(0, latestTimestamp - diff);
        }
        const key = `${chainKey}:${bn.toString()}`;
        if (blockTsCache.size >= MAX_BLOCK_TS_CACHE) {
          const oldest = blockTsCache.keys().next().value;
          if (oldest !== undefined) blockTsCache.delete(oldest);
        }
        blockTsCache.set(key, ts);
        result.set(bn, ts);
      }
    }),
  );

  return result;
}

export async function readOnChainProtocolState(
  client: MetricsRpcClient,
  chainKey: ChainKey,
  options?: { includeHiddenTokens?: boolean; suite?: ProtocolSuite },
): Promise<OnChainProtocolState> {
  const includeHiddenTokens = Boolean(options?.includeHiddenTokens);
  const suite = options?.suite ?? CURRENT_SUITE;
  const chain = CHAINS[chainKey];
  const launchpad = suite.factory;
  const feeRouter = suite.feeRouter;
  const fallbackWokb = (chain.wokb ?? "0xe538905cf8410324e03A5A23C1c177a474D59b2b") as Address;

  const [latestBlock, header] = await Promise.all([
    client.getBlockNumber(),
    client.multicall([
      { target: launchpad, callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "tokenCount" }) },
      { target: launchpad, callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "launchFeeOKB" }) },
      { target: launchpad, callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "allowedQuoteCount" }) },
      { target: launchpad, callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "wokb" }) },
      { target: launchpad, callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "dividendFactory" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "mainToken" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "mainTokenLocked" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "pendingBuybackOKB" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "totalOkbSpentOnBuybacks" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "totalMainTokenBurned" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "CREATOR_BPS" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "TREASURY_BPS" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "BUYBACK_BPS" }) },
      { target: feeRouter, callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "POOL_FEE" }) },
    ]),
  ]);

  const latestTimestamp = (await client.getBlockTimestamp(latestBlock).catch(() => 0)) || Math.floor(Date.now() / 1000);

  // "No launches" and "no answer" are different. Without this an unread contract would count as zero.
  const countRead = decodeRow<bigint>(header[0], metricsFactoryAbi, "tokenCount");
  const mainTokenRead = decodeRow<Address>(header[5], metricsFeeRouterAbi, "mainToken");
  if (countRead === null || mainTokenRead === null) throw new Error(`The ${suiteContractsLabel(suite)} could not be read`);
  const tokenCount = Math.min(MAX_METRICS_TOKENS, Number(countRead));
  const launchFeeOKB = decodeRow<bigint>(header[1], metricsFactoryAbi, "launchFeeOKB") ?? 10n ** 16n;
  const quoteCount = Math.min(500, Number(decodeRow<bigint>(header[2], metricsFactoryAbi, "allowedQuoteCount") ?? 0n));
  const wokb = (decodeRow<Address>(header[3], metricsFactoryAbi, "wokb") ?? fallbackWokb) as Address;
  const onChainDivFactory = decodeRow<Address>(header[4], metricsFactoryAbi, "dividendFactory");
  const divFactoryAddr =
    onChainDivFactory && onChainDivFactory.toLowerCase() !== ZERO_ADDRESS
      ? onChainDivFactory
      : /^0x[a-fA-F0-9]{40}$/.test(suite.dividendFactory)
        ? suite.dividendFactory
        : null;

  const mainToken = mainTokenRead;
  if (!suite.legacy) noteOfficialToken(mainToken);
  const mainTokenLocked = Boolean(decodeRow<boolean>(header[6], metricsFeeRouterAbi, "mainTokenLocked"));
  const pendingBuybackOKB = decodeRow<bigint>(header[7], metricsFeeRouterAbi, "pendingBuybackOKB") ?? 0n;
  const totalOkbSpentOnBuybacks = decodeRow<bigint>(header[8], metricsFeeRouterAbi, "totalOkbSpentOnBuybacks") ?? 0n;
  const totalMainTokenBurned = decodeRow<bigint>(header[9], metricsFeeRouterAbi, "totalMainTokenBurned") ?? 0n;
  const creatorBps = Number(decodeRow<bigint>(header[10], metricsFeeRouterAbi, "CREATOR_BPS") ?? BigInt(CREATOR_BPS));
  const treasuryBps = Number(decodeRow<bigint>(header[11], metricsFeeRouterAbi, "TREASURY_BPS") ?? BigInt(TREASURY_BPS));
  const buybackBps = Number(decodeRow<bigint>(header[12], metricsFeeRouterAbi, "BUYBACK_BPS") ?? BigInt(BUYBACK_BPS));
  const poolFeeRaw = Number(decodeRow<number>(header[13], metricsFeeRouterAbi, "POOL_FEE") ?? POOL_FEE);
  const feeBps = Math.round(poolFeeRaw / 100); // 10_000 (1.00%) -> 100 bps

  // Batch tokenAt + allowedQuotes
  const listCalls: Array<{ target: Address; callData: `0x${string}` }> = [];
  for (let i = 0; i < tokenCount; i++) {
    listCalls.push({
      target: launchpad,
      callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "tokenAt", args: [BigInt(i)] }),
    });
  }
  for (let i = 0; i < quoteCount; i++) {
    listCalls.push({
      target: launchpad,
      callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "allowedQuotes", args: [BigInt(i)] }),
    });
  }
  const listRows = await client.multicall(listCalls);

  const tokenAddresses: Address[] = [];
  for (let i = 0; i < tokenCount; i++) {
    const addr = decodeRow<Address>(listRows[i], metricsFactoryAbi, "tokenAt");
    if (addr) tokenAddresses.push(addr);
  }
  const allowedQuotes: Address[] = [];
  for (let i = 0; i < quoteCount; i++) {
    const addr = decodeRow<Address>(listRows[tokenCount + i], metricsFactoryAbi, "allowedQuotes");
    if (addr) allowedQuotes.push(addr);
  }

  // Batch getTokenInfo + pendingBuybackQuote + dividendFactory.poolOf
  const detailCalls: Array<{ target: Address; callData: `0x${string}` }> = [];
  for (const addr of tokenAddresses) {
    detailCalls.push({
      target: launchpad,
      callData: encodeFunctionData({ abi: metricsFactoryAbi, functionName: "getTokenInfo", args: [addr] }),
    });
  }
  const nonWokbQuotes = allowedQuotes.filter((q) => q.toLowerCase() !== wokb.toLowerCase());
  for (const quote of nonWokbQuotes) {
    detailCalls.push({
      target: feeRouter,
      callData: encodeFunctionData({ abi: metricsFeeRouterAbi, functionName: "pendingBuybackQuote", args: [quote] }),
    });
  }
  if (divFactoryAddr) {
    for (const addr of tokenAddresses) {
      detailCalls.push({
        target: divFactoryAddr,
        callData: encodeFunctionData({ abi: metricsDividendFactoryAbi, functionName: "poolOf", args: [addr] }),
      });
    }
  }
  const hasMainToken = mainToken.toLowerCase() !== ZERO_ADDRESS;
  if (hasMainToken) {
    detailCalls.push({
      target: mainToken,
      callData: encodeFunctionData({ abi: metricsErc20Abi, functionName: "decimals" }),
    });
    detailCalls.push({
      target: mainToken,
      callData: encodeFunctionData({ abi: metricsErc20Abi, functionName: "totalSupply" }),
    });
    detailCalls.push({
      target: mainToken,
      callData: encodeFunctionData({ abi: metricsErc20Abi, functionName: "balanceOf", args: [DEAD_ADDRESS] }),
    });
  }

  const detailRows = await client.multicall(detailCalls);
  let cursor = 0;

  type RawTokenInfo = {
    token: Address;
    creator: Address;
    feeRecipient: Address;
    createdAt: bigint;
    pool: Address;
    tokenIsToken0: boolean;
    quote: Address;
    extraTaxBps: number;
    quoteDecimals: number;
  };

  const rawInfos: Array<{ address: Address; info: RawTokenInfo }> = [];
  for (const addr of tokenAddresses) {
    const info = decodeRow<RawTokenInfo>(detailRows[cursor++], metricsFactoryAbi, "getTokenInfo");
    if (info) rawInfos.push({ address: addr, info });
  }

  const pendingBuybackByQuote: Record<string, bigint> = {};
  for (const quote of nonWokbQuotes) {
    const val = decodeRow<bigint>(detailRows[cursor++], metricsFeeRouterAbi, "pendingBuybackQuote") ?? 0n;
    pendingBuybackByQuote[quote.toLowerCase()] = val;
  }

  const poolByToken = new Map<string, Address>();
  if (divFactoryAddr) {
    for (const addr of tokenAddresses) {
      const pool = decodeRow<Address>(detailRows[cursor++], metricsDividendFactoryAbi, "poolOf");
      if (pool && pool.toLowerCase() !== ZERO_ADDRESS) {
        poolByToken.set(addr.toLowerCase(), pool);
      }
    }
  }

  const mainTokenDecimals = hasMainToken
    ? Number(decodeRow<number>(detailRows[cursor++], metricsErc20Abi, "decimals") ?? 18)
    : 18;
  const mainTokenTotalSupply = hasMainToken
    ? (decodeRow<bigint>(detailRows[cursor++], metricsErc20Abi, "totalSupply") ?? undefined)
    : undefined;
  const mainTokenDeadBalance = hasMainToken
    ? (decodeRow<bigint>(detailRows[cursor++], metricsErc20Abi, "balanceOf") ?? undefined)
    : undefined;

  const tokens: TokenMetricsInfo[] = rawInfos.map(({ address, info }) => {
    const quote = (info.quote && info.quote.toLowerCase() !== ZERO_ADDRESS ? info.quote : wokb) as Address;
    const divPool = poolByToken.get(address.toLowerCase()) ?? payoutPoolOf({ address, feeRecipient: info.feeRecipient, factory: suite.factory });
    return {
      address,
      creator: info.creator,
      feeRecipient: info.feeRecipient,
      pool: info.pool,
      quote,
      quoteDecimals: Number(info.quoteDecimals || 18),
      tokenIsToken0: Boolean(info.tokenIsToken0),
      extraTaxBps: Number(info.extraTaxBps || 0),
      createdAt: Number(info.createdAt || 0n),
      dividendPool: divPool,
    };
  });

  // Resolve quote metadata (known QUOTE_ASSETS + on-chain fallback for any unknown quote)
  const quoteAddrSet = new Set<string>([wokb.toLowerCase()]);
  for (const q of allowedQuotes) quoteAddrSet.add(q.toLowerCase());
  for (const t of tokens) quoteAddrSet.add(t.quote.toLowerCase());

  const quotes: QuoteMeta[] = [];
  const unknownQuotes: Address[] = [];
  for (const lower of quoteAddrSet) {
    if (lower === wokb.toLowerCase()) {
      quotes.push({ address: wokb, symbol: "OKB", decimals: 18, isNativeOkb: true });
      continue;
    }
    const known = quoteByAddress(lower);
    if (known) {
      quotes.push({
        address: known.address,
        symbol: known.symbol,
        decimals: known.decimals,
        isNativeOkb: false,
      });
    } else {
      unknownQuotes.push(lower as Address);
    }
  }

  // Batch unknown quote metadata + visible dividend pool snapshots
  const visibleDivPools = tokens
    .filter((t) => (includeHiddenTokens || !isHiddenExploreToken(t.address)) && t.dividendPool !== null)
    .map((t) => ({ launchToken: t.address, pool: t.dividendPool!, quote: t.quote }));

  const extraCalls: Array<{ target: Address; callData: `0x${string}` }> = [];
  for (const q of unknownQuotes) {
    extraCalls.push({ target: q, callData: encodeFunctionData({ abi: metricsErc20Abi, functionName: "symbol" }) });
    extraCalls.push({ target: q, callData: encodeFunctionData({ abi: metricsErc20Abi, functionName: "decimals" }) });
  }
  for (const dp of visibleDivPools) {
    extraCalls.push({
      target: dp.pool,
      callData: encodeFunctionData({ abi: metricsDividendPoolAbi, functionName: "rewardAsset" }),
    });
    extraCalls.push({
      target: dp.pool,
      callData: encodeFunctionData({ abi: metricsDividendPoolAbi, functionName: "totalReceived" }),
    });
    extraCalls.push({
      target: dp.pool,
      callData: encodeFunctionData({ abi: metricsDividendPoolAbi, functionName: "totalClaimed" }),
    });
    extraCalls.push({
      target: dp.pool,
      callData: encodeFunctionData({ abi: metricsDividendPoolAbi, functionName: "roundCount" }),
    });
  }

  const extraRows = await client.multicall(extraCalls);
  let extraCursor = 0;
  for (const q of unknownQuotes) {
    const sym = decodeRow<string>(extraRows[extraCursor++], metricsErc20Abi, "symbol") ?? `${q.slice(0, 6)}…${q.slice(-4)}`;
    const dec = Number(decodeRow<number>(extraRows[extraCursor++], metricsErc20Abi, "decimals") ?? 18);
    quotes.push({ address: q, symbol: sym, decimals: dec, isNativeOkb: false });
  }

  const dividendPools: DividendPoolSnapshot[] = [];
  for (const dp of visibleDivPools) {
    const rewardAsset = decodeRow<Address>(extraRows[extraCursor++], metricsDividendPoolAbi, "rewardAsset");
    const totalReceived = decodeRow<bigint>(extraRows[extraCursor++], metricsDividendPoolAbi, "totalReceived");
    const totalClaimed = decodeRow<bigint>(extraRows[extraCursor++], metricsDividendPoolAbi, "totalClaimed");
    const roundCount = decodeRow<bigint>(extraRows[extraCursor++], metricsDividendPoolAbi, "roundCount") ?? 0n;
    dividendPools.push({
      launchToken: dp.launchToken,
      pool: dp.pool,
      rewardAsset:
        rewardAsset ?? (dp.quote.toLowerCase() === wokb.toLowerCase() ? ZERO_ADDRESS : dp.quote),
      totalReceived: totalReceived ?? 0n,
      totalClaimed: totalClaimed ?? 0n,
      roundCount,
      ...(totalReceived === null || totalClaimed === null ? { unread: true } : {}),
    });
  }

  return {
    latestBlock,
    latestTimestamp,
    launchFeeOKB,
    wokb,
    mainToken,
    mainTokenLocked,
    mainTokenDecimals,
    mainTokenTotalSupply,
    mainTokenDeadBalance,
    pendingBuybackOKB,
    pendingBuybackByQuote,
    totalOkbSpentOnBuybacks,
    totalMainTokenBurned,
    feeBps,
    creatorBps,
    treasuryBps,
    buybackBps,
    tokens,
    unreadTokens: tokenCount - tokens.length,
    quotes,
    dividendPools,
  };
}

function logUid(log: RawRpcLog): string {
  return `${log.transactionHash.toLowerCase()}:${BigInt(log.logIndex).toString()}`;
}

function ingestRawLogs(
  logs: RawRpcLog[],
  timestamps: Map<bigint, number>,
  state: OnChainProtocolState,
  cache: EventCacheState,
  suite: ProtocolSuite,
): void {
  const feeRouterLower = suite.feeRouter.toLowerCase();
  const launchpadLower = suite.factory.toLowerCase();
  const poolToToken = new Map<string, TokenMetricsInfo>();
  const divPoolToToken = new Map<string, TokenMetricsInfo>();
  for (const t of state.tokens) {
    poolToToken.set(t.pool.toLowerCase(), t);
    if (t.dividendPool) divPoolToToken.set(t.dividendPool.toLowerCase(), t);
  }

  for (const raw of logs) {
    const addr = raw.address.toLowerCase();
    const blockNumber = BigInt(raw.blockNumber);
    const timestamp = timestamps.get(blockNumber) ?? 0;
    const txHash = raw.transactionHash as `0x${string}`;
    const logIndex = Number(BigInt(raw.logIndex));
    const uid = logUid(raw);

    if (addr === feeRouterLower) {
      try {
        const decoded = decodeEventLog({
          abi: metricsFeeRouterAbi,
          data: raw.data as `0x${string}`,
          topics: raw.topics as [`0x${string}`, ...`0x${string}`[]],
        });
        if (decoded.eventName === "FeeRouted") {
          const args = decoded.args;
          cache.feeRouted.set(uid, {
            kind: "okb",
            token: args.token,
            quote: state.wokb,
            feeRecipient: args.feeRecipient,
            totalFee: args.totalFee,
            creatorShare: args.creatorShare,
            treasuryShare: args.treasuryShare,
            buybackShare: args.buybackShare,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        } else if (decoded.eventName === "QuoteFeeRouted") {
          const args = decoded.args;
          cache.feeRouted.set(uid, {
            kind: "quote",
            token: args.token,
            quote: args.quote,
            feeRecipient: args.feeRecipient,
            totalFee: args.totalFee,
            creatorShare: args.creatorShare,
            treasuryShare: args.treasuryShare,
            buybackShare: args.buybackShare,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        } else if (decoded.eventName === "BuybackAndBurn") {
          const args = decoded.args;
          cache.buybacks.set(uid, {
            kind: "okb",
            quote: state.wokb,
            spent: args.okbSpent,
            okbEquivalent: args.okbSpent,
            tokensBurned: args.tokensBurned,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        } else if (decoded.eventName === "QuoteBuybackAndBurn") {
          const args = decoded.args;
          cache.buybacks.set(uid, {
            kind: "quote",
            quote: args.quote,
            spent: args.quoteSpent,
            okbEquivalent: args.okbOut,
            tokensBurned: args.tokensBurned,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        }
      } catch {
        // Ignore unrelated FeeRouter events
      }
      continue;
    }

    if (addr === launchpadLower) {
      try {
        const decoded = decodeEventLog({
          abi: metricsFactoryAbi,
          data: raw.data as `0x${string}`,
          topics: raw.topics as [`0x${string}`, ...`0x${string}`[]],
        });
        if (decoded.eventName === "LaunchFeeUpdated") {
          cache.launchFeeUpdates.set(uid, {
            launchFeeOKB: decoded.args.launchFeeOKB,
            blockNumber,
            timestamp,
          });
        }
      } catch {
        // Ignore other factory events
      }
      continue;
    }

    const swapToken = poolToToken.get(addr);
    if (swapToken) {
      try {
        const decoded = decodeEventLog({
          abi: metricsV3PoolAbi,
          data: raw.data as `0x${string}`,
          topics: raw.topics as [`0x${string}`, ...`0x${string}`[]],
        });
        if (decoded.eventName === "Swap") {
          const rawQuoteDelta = swapToken.tokenIsToken0 ? decoded.args.amount1 : decoded.args.amount0;
          const quoteVolume = rawQuoteDelta < 0n ? -rawQuoteDelta : rawQuoteDelta;
          cache.swaps.set(uid, {
            pool: swapToken.pool,
            token: swapToken.address,
            quote: swapToken.quote,
            quoteVolume,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        }
      } catch {
        // Ignore non-Swap pool events (Mint, Collect, Burn, Initialize)
      }
      continue;
    }

    const divToken = divPoolToToken.get(addr);
    if (divToken) {
      try {
        const decoded = decodeEventLog({
          abi: metricsDividendPoolAbi,
          data: raw.data as `0x${string}`,
          topics: raw.topics as [`0x${string}`, ...`0x${string}`[]],
        });
        if (decoded.eventName === "RewardsSynced") {
          cache.dividendEvents.set(uid, {
            pool: divToken.dividendPool!,
            launchToken: divToken.address,
            rewardAsset: decoded.args.rewardAsset,
            kind: "synced",
            amount: decoded.args.newlyArrived,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        } else if (decoded.eventName === "RewardsClaimed") {
          cache.dividendEvents.set(uid, {
            pool: divToken.dividendPool!,
            launchToken: divToken.address,
            rewardAsset: decoded.args.rewardAsset,
            kind: "claimed",
            user: decoded.args.user,
            amount: decoded.args.amount,
            blockNumber,
            timestamp,
            txHash,
            logIndex,
          });
        }
      } catch {
        // Ignore other dividend pool events
      }
    }
  }
}

/** Names one set of contracts, so its stored history stays valid when the site moves on to a newer one. */
export function metricsScopeKey(chainKey: ChainKey, suite: ProtocolSuite = CURRENT_SUITE): string {
  return `${chainKey}:${suite.feeRouter.toLowerCase()}:${suite.factory.toLowerCase()}:${suite.deployBlock.toString()}:all`;
}

export async function syncProtocolEvents(
  client: MetricsRpcClient,
  chainKey: ChainKey,
  state: OnChainProtocolState,
  budgetMs: number = DEFAULT_SCAN_BUDGET_MS,
  options?: { chunkSize?: bigint; concurrency?: number; suite?: ProtocolSuite },
): Promise<IndexedMetricsEvents> {
  const suite = options?.suite ?? CURRENT_SUITE;
  const deployBlock = suite.deployBlock;
  const chunkSize = options?.chunkSize ?? DEFAULT_LOG_CHUNK_SIZE;
  const concurrency = options?.concurrency ?? DEFAULT_SCAN_CONCURRENCY;
  const store = getMetricsCheckpointStore();
  // One scope for public and internal views: hidden verification tokens are indexed too so the
  // public view can subtract their share of the buyback reserve, and filtered at aggregation.
  const scopeKey = metricsScopeKey(chainKey, suite);

  let cache = eventCacheByScope.get(scopeKey);
  if (!cache) {
    const persisted = await store.load(scopeKey);
    if (persisted) {
      cache = {
        scopeKey,
        oldestScanned: persisted.oldestScanned,
        newestScanned: persisted.newestScanned,
        completeHistory: persisted.completeHistory,
        feeRouted: new Map(persisted.feeRouted),
        swaps: new Map(persisted.swaps),
        buybacks: new Map(persisted.buybacks),
        launchFeeUpdates: new Map(persisted.launchFeeUpdates),
        dividendEvents: new Map(persisted.dividendEvents),
        swapRollups: persisted.swapRollups ?? [],
      };
    } else {
      cache = {
        scopeKey,
        oldestScanned: state.latestBlock + 1n,
        newestScanned: deployBlock > 0n ? deployBlock - 1n : 0n,
        completeHistory: false,
        feeRouted: new Map(),
        swaps: new Map(),
        buybacks: new Map(),
        launchFeeUpdates: new Map(),
        dividendEvents: new Map(),
        swapRollups: [],
      };
    }
    eventCacheByScope.set(scopeKey, cache);
  }

  const addressSet = new Set<string>([
    suite.feeRouter.toLowerCase(),
    suite.factory.toLowerCase(),
  ]);
  // Hidden tokens' pools are indexed as well; aggregate.ts drops their swaps from the public view.
  for (const t of state.tokens) {
    addressSet.add(t.pool.toLowerCase());
    if (t.dividendPool) addressSet.add(t.dividendPool.toLowerCase());
  }
  const addresses = [...addressSet] as Address[];

  const startMs = Date.now();
  const rawLogs: RawRpcLog[] = [];
  let checkpointDirty = false;

  // 1. Scan forward from newestScanned + 1 -> latestBlock
  const hasPreviousRange = cache.newestScanned >= deployBlock && cache.oldestScanned <= cache.newestScanned;
  const forwardFrom = hasPreviousRange ? cache.newestScanned + 1n : deployBlock;
  if (forwardFrom <= state.latestBlock) {
    const remaining = Math.max(500, budgetMs - (Date.now() - startMs));
    const fwd = await scanLogsAdaptive(client, {
      fromBlock: forwardFrom,
      toBlock: state.latestBlock,
      addresses,
      eventTopics: EVENT_TOPICS,
      maxChunkSize: chunkSize,
      concurrency,
      newestFirst: !hasPreviousRange, // newestFirst on cold start for instant 24h; ascending on incremental delta
      budgetMs: remaining,
    });
    rawLogs.push(...fwd.logs);
    if (fwd.hasScanned) {
      checkpointDirty = true;
      if (!hasPreviousRange) {
        cache.oldestScanned = fwd.scannedFromBlock;
        cache.newestScanned = fwd.scannedToBlock;
      } else if (fwd.scannedToBlock > cache.newestScanned) {
        cache.newestScanned = fwd.scannedToBlock;
      }
      if (fwd.complete && cache.oldestScanned <= deployBlock && cache.newestScanned >= state.latestBlock) {
        cache.completeHistory = true;
      }
    }
  }

  // 2. Backfill older blocks toward deployBlock if budget remains
  if (!cache.completeHistory && cache.oldestScanned > deployBlock) {
    const remaining = budgetMs - (Date.now() - startMs);
    if (remaining > 500) {
      const backTo = cache.oldestScanned - 1n;
      const back = await scanLogsAdaptive(client, {
        fromBlock: deployBlock,
        toBlock: backTo,
        addresses,
        eventTopics: EVENT_TOPICS,
        maxChunkSize: chunkSize,
        concurrency,
        newestFirst: true,
        budgetMs: remaining,
      });
      rawLogs.push(...back.logs);
      if (back.hasScanned) {
        checkpointDirty = true;
        if (back.scannedFromBlock < cache.oldestScanned) {
          cache.oldestScanned = back.scannedFromBlock;
        }
        if (back.complete && cache.oldestScanned <= deployBlock && cache.newestScanned >= state.latestBlock) {
          cache.completeHistory = true;
        }
      }
    }
  }

  // Re-verify completeness against current head
  const isComplete =
    cache.oldestScanned <= deployBlock &&
    cache.newestScanned >= state.latestBlock &&
    cache.oldestScanned <= cache.newestScanned;
  cache.completeHistory = isComplete;

  if (rawLogs.length > 0) {
    const uniqueBlocks = [...new Set(rawLogs.map((l) => BigInt(l.blockNumber)))];
    const timestamps = await resolveBlockTimestamps(
      client,
      chainKey,
      uniqueBlocks,
      state.latestBlock,
      state.latestTimestamp,
    );
    ingestRawLogs(rawLogs, timestamps, state, cache, suite);
  }

  if (checkpointDirty && (store.kind !== "kv" || Date.now() - (lastKvSave.get(scopeKey) ?? 0) >= KV_SAVE_GAP_MS)) {
    if (store.kind === "kv") lastKvSave.set(scopeKey, Date.now());
    await store.save({
      version: 1,
      scopeKey,
      oldestScanned: cache.oldestScanned,
      newestScanned: cache.newestScanned,
      completeHistory: cache.completeHistory,
      feeRouted: [...cache.feeRouted.entries()],
      swaps: [...cache.swaps.entries()],
      buybacks: [...cache.buybacks.entries()],
      launchFeeUpdates: [...cache.launchFeeUpdates.entries()],
      dividendEvents: [...cache.dividendEvents.entries()],
      swapRollups: cache.swapRollups,
      savedAtMs: Date.now(),
    }).catch(() => undefined); // The figures are complete without it. Only the next cold start is slower.
  }

  return {
    feeRouted: [...cache.feeRouted.values()],
    swaps: [...cache.swaps.values()],
    buybacks: [...cache.buybacks.values()],
    launchFeeUpdates: [...cache.launchFeeUpdates.values()],
    dividendEvents: [...cache.dividendEvents.values()],
    swapRollups: cache.swapRollups,
    scannedFromBlock: cache.oldestScanned,
    scannedToBlock: cache.newestScanned,
    deployBlock,
    completeHistory: cache.completeHistory,
    storageKind: store.kind,
  };
}

async function resolveUsdPricesByAddress(
  chainKey: ChainKey,
  states: readonly OnChainProtocolState[],
): Promise<Record<string, number>> {
  const quotes = states.flatMap((state) => state.quotes);
  const neededAssets = QUOTE_ASSETS.filter(
    (asset) =>
      asset.kind === "okb" ||
      quotes.some((q) => q.address.toLowerCase() === asset.address.toLowerCase()),
  );
  let byId: Record<string, number> = {};
  try {
    byId = await readQuoteUsdPrices(chainKey, neededAssets);
  } catch {
    byId = {};
  }

  const byAddr: Record<string, number> = {};
  for (const asset of neededAssets) {
    const price = byId[asset.id];
    if (typeof price === "number" && Number.isFinite(price) && price > 0) {
      byAddr[asset.address.toLowerCase()] = price;
      if (asset.kind === "okb") {
        byAddr["okb"] = price;
        for (const state of states) byAddr[state.wokb.toLowerCase()] = price;
      }
    }
  }
  for (const q of quotes) {
    const key = q.address.toLowerCase();
    if (!byAddr[key] && (q.symbol === "USDC" || q.symbol === "USDG" || q.symbol === "USDT0")) {
      byAddr[key] = 1;
    }
  }
  return byAddr;
}

export async function buildLiveMetrics(
  chainKey: ChainKey = "mainnet",
  options?: { budgetMs?: number; includeHiddenTokens?: boolean },
): Promise<MetricsResponse> {
  if (!contractsReady(chainKey)) {
    return {
      updatedAt: new Date().toISOString(),
      totals: {
        volumeUsd: 0,
        feesUsd: 0,
        treasuryUsd: 0,
        buybackUsd: 0,
        creatorUsd: 0,
        holderUsd: 0,
        launchFeesUsd: 0,
        launches: 0,
        trades: 0,
      },
      last24h: {
        volumeUsd: 0,
        feesUsd: 0,
        treasuryUsd: 0,
        buybackUsd: 0,
        creatorUsd: 0,
        holderUsd: 0,
        launchFeesUsd: 0,
        launches: 0,
        trades: 0,
      },
      paidToHolders: { usd: 0, complete: true },
      daily: [],
      byAsset: [],
      buyback: {
        active: false,
        mainToken: null,
        reserveUsd: 0,
        spentUsd: 0,
        tokensBought: "0",
        tokensBurned: "0",
        percentSupplyBurned: 0,
        circulatingSupply: null,
        recent: [],
      },
      split: {
        feeBps: Math.round(POOL_FEE / 100),
        creatorBps: CREATOR_BPS,
        treasuryBps: TREASURY_BPS,
        buybackBps: BUYBACK_BPS,
      },
      coverage: {
        complete: true,
        fromBlock: DEPLOY_BLOCK.toString(),
        toBlock: DEPLOY_BLOCK.toString(),
        deployBlock: DEPLOY_BLOCK.toString(),
        latestBlock: DEPLOY_BLOCK.toString(),
        scannedBlocks: 0,
        totalBlocks: 0,
        percentScanned: 100,
        missingContracts: [],
        unreadTokens: 0,
        storage: getMetricsCheckpointStore().kind,
        note: null,
      },
    };
  }

  const client = new MetricsRpcClient({ urls: metricsRpcUrlsFor(chainKey) });
  const includeHiddenTokens = Boolean(options?.includeHiddenTokens);
  const failures: unknown[] = [];
  const failed = (error: unknown) => {
    failures.push(error);
    return null;
  };
  const states = await Promise.all(ALL_SUITES.map((suite) => readOnChainProtocolState(client, chainKey, { includeHiddenTokens, suite }).catch(failed)));
  const [logs, usdPricesByAddress] = await Promise.all([
    Promise.all(
      ALL_SUITES.map((suite, index) => {
        const state = states[index];
        if (!state) return null;
        return syncProtocolEvents(client, chainKey, state, options?.budgetMs ?? DEFAULT_SCAN_BUDGET_MS, {
          suite,
          // The nodes see the same number of requests at a time, however many sets of contracts there are.
          concurrency: Math.max(1, Math.floor(DEFAULT_SCAN_CONCURRENCY / ALL_SUITES.length)),
        }).catch(failed);
      }),
    ),
    resolveUsdPricesByAddress(chainKey, states.filter((state) => state !== null)),
  ]);
  const parts = ALL_SUITES.map((_, index) => {
    const [state, events] = [states[index], logs[index]];
    return state && events ? { state, events } : null;
  });
  const [first, ...others] = parts.filter((part) => part !== null);
  if (!first) throw failures[0];

  return computeMetricsResponse({
    ...first,
    others,
    missingContracts: ALL_SUITES.filter((_, index) => parts[index] === null).map(suiteContractsLabel),
    usdPricesByAddress,
    nowMs: Date.now(),
    includeHiddenTokens,
  });
}

export async function getMetrics(chainKey: ChainKey = "mainnet"): Promise<MetricsResponse> {
  const now = Date.now();
  const cached = responseCache.get(chainKey);
  if (cached && cached.freshUntil > now) {
    return cached.value;
  }

  let pending = responseInflight.get(chainKey);
  if (!pending && metricsRetryAfter > now) {
    if (cached) return cached.value;
    throw new Error("Metrics are unavailable right now");
  }
  if (!pending) {
    pending = buildLiveMetrics(chainKey)
      .then((value) => {
        const stamped = Date.now();
        const kept = responseCache.get(chainKey);
        if (value.coverage.missingContracts.length > 0 && kept && kept.value.coverage.missingContracts.length === 0 && stamped - Date.parse(kept.value.updatedAt) < METRICS_LAST_FULL_MS) {
          metricsRetryAfter = stamped + METRICS_RETRY_MS;
          return kept.value;
        }
        responseCache.set(chainKey, {
          value,
          freshUntil: stamped + METRICS_FRESH_MS,
          staleUntil: stamped + METRICS_STALE_MS,
        });
        return value;
      })
      .catch((error: unknown) => {
        metricsRetryAfter = Date.now() + METRICS_RETRY_MS;
        throw error;
      })
      .finally(() => {
        responseInflight.delete(chainKey);
      });
    responseInflight.set(chainKey, pending);
  }

  if (cached && cached.staleUntil > now) {
    void pending.catch(() => undefined);
    return cached.value;
  }

  // Old figures are better than an error page while the chain cannot be read.
  return cached ? pending.catch(() => cached.value) : pending;
}

/**
 * What one coin has sent to one wallet since launch, added up from the payout events, or null when that can't be known:
 * the scan is not finished, or a stored payout doesn't name its receiver.
 */
export async function readPaidToWallet(chainKey: ChainKey, token: Address, wallet: Address): Promise<bigint | null> {
  await getMetrics(chainKey);
  let paid = 0n;
  for (const suite of ALL_SUITES) {
    const cache = eventCacheByScope.get(metricsScopeKey(chainKey, suite));
    if (!cache?.completeHistory) return null;
    for (const event of cache.dividendEvents.values()) {
      if (event.kind !== "claimed" || event.launchToken.toLowerCase() !== token.toLowerCase()) continue;
      if (!event.user) return null;
      if (event.user.toLowerCase() === wallet.toLowerCase()) paid += event.amount;
    }
  }
  return paid;
}
