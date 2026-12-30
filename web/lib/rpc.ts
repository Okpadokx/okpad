import type { BrandWarning } from "./brandWarning.ts";
import {
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  fallback,
  http,
  type Address,
  type PublicClient,
} from "viem";
import { CHAINS, rpcUrlsFor, type ChainKey, type XLayerChain } from "./chains";
import { MULTICALL3, contractsReady, FEE_ROUTER_ADDRESS, POOL_FEE } from "./config";
import { erc20Abi, feeRouterAbi, launchpadAbi, multicall3Abi, poolAbi, quoterAbi } from "./abi";
import { quoteByAddress , QUOTE_ASSETS} from "./quotes";
import { ALL_SUITES, CURRENT_SUITE, LEGACY_SUITES, type ProtocolSuite } from "./suites";

export type Telemetry = {
  chainId: number | null;
  blockNumber: bigint | null;
  gasPrice: bigint | null;
  rpcOk: boolean;
  error?: string;
};

export type TokenRow = {
  address: Address;
  /** Factory that launched the token; identifies its protocol suite (lib/suites.ts). */
  factory?: Address;
  creator: Address;
  feeRecipient: Address;
  name: string;
  symbol: string;
  metadataURI: string;
  createdAt: bigint;
  pool: Address;
  positionId: bigint;
  lpNftTokenId: bigint;
  startingMcOkb: bigint;
  tokenIsToken0: boolean;
  quote: Address;
  startingMc: bigint;
  extraTaxBps: number;
  quoteDecimals: number;
  quoteSymbol: string;
  tokenDecimals: number;
  totalSupply: bigint;
  price: bigint;
  marketCap: bigint;
  volumeOkb: bigint;
  liquidity: bigint;
  /** Quote asset (OKB/WOKB or the ERC-20 quote) actually held by the pool, in quote units. */
  poolQuoteBalance?: bigint;
  /** The launched token held by the pool, in token units. Part of the pool, but not money someone put in. */
  poolTokenBalance?: bigint;
  /** Set by the server when the token uses the OKPad name or links but is not the official token. */
  brandWarning?: BrandWarning;
  quoteUsd: number;
  priceUsd: number;
  marketCapUsd: number;
  volume24hUsd: number;
  priceChange24hPct: number | null;
  txns24h: { buys: number; sells: number };
};

const poolLiquidityAbi = [
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] },
] as const;

type TokenInfo = {
  creator: Address;
  feeRecipient: Address;
  name: string;
  symbol: string;
  metadataURI: string;
  createdAt: bigint;
  pool: Address;
  positionId: bigint;
  startingMcOkb: bigint;
  tokenIsToken0: boolean;
  quote: Address;
  startingMc: bigint;
  extraTaxBps: number;
  quoteDecimals: number;
};

/** Keyed by chain and factory. */
const discoveryCache = new Map<string, { count: bigint; infos: Array<{ address: Address; info: TokenInfo }> }>();

const MARKET_CALLS_PER_TOKEN = 6;
const WOKB_ADDRESS = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";

const RECENT_BLOCK_WINDOW = 400n;

export function recentFromBlock(latest: bigint): bigint {
  return latest > RECENT_BLOCK_WINDOW ? latest - RECENT_BLOCK_WINDOW : 0n;
}

export type FeeRouterState = {
  mainToken: Address;
  mainTokenLocked: boolean;
  platformTreasury: Address;
  pendingBuybackOKB: bigint;
  totalFeesCollected: bigint;
  totalCreatorFeesAccrued: bigint;
  totalTreasuryFeesAccrued: bigint;
  totalOkbSpentOnBuybacks: bigint;
  totalMainTokenBurned: bigint;
  treasuryFees: bigint;
  mainTokenSupply: bigint;
};

export type TradeTapeItem = {
  kind: "buy" | "sell";
  token: Address;
  trader: Address;
  okb: bigint;
  tokens: bigint;
  txHash: `0x${string}`;
  blockNumber: bigint;
  timestamp?: number;
  sqrtPriceX96?: bigint;
};

export type ProtocolStats = {
  tokensLaunched: number;
  volume24h: bigint;
  totalTrades: number;
  pendingBuybackOKB: bigint;
};

export type SwapPoint = {
  token: Address;
  timestamp: number;
  blockNumber: bigint;
  price: bigint;
  okb: bigint;
};

export type BurnTapeItem = {
  okbSpent: bigint;
  tokensBurned: bigint;
  txHash: `0x${string}`;
  blockNumber: bigint;
};

function rpcEndpoint(chain: XLayerChain): string {
  if (typeof window !== "undefined") return `${window.location.origin}/api/rpc?chain=${chain.key}`;
  return rpcUrlsFor(chain)[0];
}

const RPC_TIMEOUT_MS = 4_500;
const clientCache = new Map<string, PublicClient>();

function clientTransports(chain: XLayerChain) {
  const urls = typeof window !== "undefined" ? [rpcEndpoint(chain), ...rpcUrlsFor(chain)] : rpcUrlsFor(chain);
  return [...new Set(urls)].map((url) => http(url, { timeout: RPC_TIMEOUT_MS, retryCount: 0 }));
}

function clientFor(chain: XLayerChain): PublicClient {
  const scope = typeof window !== "undefined" ? `browser:${window.location.origin}:${chain.key}` : `server:${chain.key}`;
  const cached = clientCache.get(scope);
  if (cached) return cached;
  const created = createPublicClient({
    transport: fallback(clientTransports(chain), { rank: false }),
  });
  clientCache.set(scope, created);
  return created;
}

const LOG_RANGE = 100n;
const LOG_CACHE_TTL_MS = 3_000;
const LOG_CONCURRENCY = 4;

type CachedLogs = { from: bigint; to: bigint; logs: unknown[]; fetchedAt: number };

const logCache = new Map<string, CachedLogs>();
const logInflight = new Map<string, Promise<unknown[]>>();

const blockTimestampCache = new Map<string, number>();
const blockTimestampInflight = new Map<string, Promise<number>>();
const MAX_BLOCK_TIMESTAMP_CACHE = 2_000;

function logCacheKey(args: NonNullable<Parameters<PublicClient["getLogs"]>[0]>): string {
  const event = "event" in args ? args.event : undefined;
  const eventName = event && typeof event === "object" && "name" in event ? String(event.name) : "";
  const filterArgs = "args" in args ? args.args ?? null : null;
  return JSON.stringify({
    address: args.address ?? null,
    event: eventName,
    args: filterArgs,
  });
}

export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function getBlockTimestampCached(client: PublicClient, chainKey: ChainKey, blockNumber: bigint): Promise<number> {
  const key = `${chainKey}:${blockNumber.toString()}`;
  const cached = blockTimestampCache.get(key);
  if (cached !== undefined) return cached;
  const pending = blockTimestampInflight.get(key);
  if (pending) return pending;

  const task = client
    .getBlock({ blockNumber })
    .then((block) => {
      const ts = Number(block.timestamp);
      if (blockTimestampCache.size >= MAX_BLOCK_TIMESTAMP_CACHE) {
        const oldest = blockTimestampCache.keys().next().value;
        if (oldest !== undefined) blockTimestampCache.delete(oldest);
      }
      blockTimestampCache.set(key, ts);
      return ts;
    })
    .catch(() => 0)
    .finally(() => {
      blockTimestampInflight.delete(key);
    });

  blockTimestampInflight.set(key, task);
  return task;
}

async function getLogsChunked<T>(
  client: PublicClient,
  args: NonNullable<Parameters<PublicClient["getLogs"]>[0]>,
): Promise<T[]> {
  const key = logCacheKey(args);
  const now = Date.now();
  const cachedEarly = logCache.get(key);
  if (cachedEarly && now - cachedEarly.fetchedAt < LOG_CACHE_TTL_MS && typeof args.toBlock !== "bigint") {
    return cachedEarly.logs as T[];
  }

  const latest = typeof args.toBlock === "bigint" ? args.toBlock : await client.getBlockNumber();
  const requested = typeof args.fromBlock === "bigint" ? args.fromBlock : recentFromBlock(latest);
  const floor = recentFromBlock(latest);
  const start = requested > floor ? requested : floor;
  if (start > latest) return [];

  if (cachedEarly && cachedEarly.to >= latest && cachedEarly.from <= start && now - cachedEarly.fetchedAt < LOG_CACHE_TTL_MS) {
    return cachedEarly.logs as T[];
  }

  const pending = logInflight.get(key);
  if (pending) return (await pending) as T[];

  const task = (async () => {
    const cached = logCache.get(key);
    let logs: unknown[] = [];
    let from = start;
    if (cached && cached.to <= latest && cached.to >= start) {
      logs = cached.logs.slice();
      from = cached.to + 1n;
    }

    const ranges: Array<{ fromBlock: bigint; toBlock: bigint }> = [];
    for (let cursor = from; cursor <= latest; cursor += LOG_RANGE + 1n) {
      const toBlock = cursor + LOG_RANGE > latest ? latest : cursor + LOG_RANGE;
      ranges.push({ fromBlock: cursor, toBlock });
    }

    if (ranges.length > 0) {
      const parts = await mapWithConcurrency(ranges, LOG_CONCURRENCY, (range) =>
        client.getLogs({ ...args, fromBlock: range.fromBlock, toBlock: range.toBlock } as never) as Promise<unknown[]>,
      );
      for (const part of parts) logs.push(...part);
    }

    const latestFloor = recentFromBlock(latest);
    logs = logs.filter((log) => {
      const blockNumber = (log as { blockNumber?: bigint }).blockNumber;
      return typeof blockNumber !== "bigint" || blockNumber >= latestFloor;
    });
    logCache.set(key, { from: latestFloor, to: latest, logs, fetchedAt: Date.now() });
    return logs;
  })().finally(() => {
    logInflight.delete(key);
  });

  logInflight.set(key, task);
  return (await task) as T[];
}

const TELEMETRY_FRESH_MS = 5_000;
const telemetryCache = new Map<ChainKey, { value: Telemetry; expires: number }>();
const telemetryInflight = new Map<ChainKey, Promise<Telemetry>>();

export async function readTelemetry(chainKey: ChainKey): Promise<Telemetry> {
  const now = Date.now();
  const cached = telemetryCache.get(chainKey);
  if (cached && cached.expires > now) return cached.value;

  const pending = telemetryInflight.get(chainKey);
  if (pending) return pending;

  const task = (async (): Promise<Telemetry> => {
    const chain = CHAINS[chainKey];
    const client = clientFor(chain);
    try {
      const [blockNumber, gasPrice] = await Promise.all([
        client.getBlockNumber(),
        client.getGasPrice(),
      ]);
      const value: Telemetry = { chainId: chain.id, blockNumber, gasPrice, rpcOk: true };
      telemetryCache.set(chainKey, { value, expires: Date.now() + TELEMETRY_FRESH_MS });
      return value;
    } catch (err) {
      const lastError = err instanceof Error ? err.message : "RPC unavailable";
      return { chainId: null, blockNumber: null, gasPrice: null, rpcOk: false, error: lastError };
    }
  })().finally(() => {
    telemetryInflight.delete(chainKey);
  });

  telemetryInflight.set(chainKey, task);
  return task;
}

export async function multicall(
  client: PublicClient,
  calls: { target: Address; callData: `0x${string}` }[],
  blockNumber?: bigint,
) {
  if (calls.length === 0) return [];
  const blockOpt = blockNumber !== undefined ? { blockNumber } : {};
  try {
    return await client.readContract({
      address: MULTICALL3,
      abi: multicall3Abi,
      functionName: "aggregate3",
      args: [calls.map((c) => ({ target: c.target, allowFailure: true, callData: c.callData }))],
      ...blockOpt,
    });
  } catch {
    return mapWithConcurrency(calls, 8, async (call) => {
      try {
        const data = await client.call({ to: call.target, data: call.callData, ...blockOpt });
        return { success: true, returnData: (data.data || "0x") as `0x${string}` };
      } catch {
        return { success: false, returnData: "0x" as `0x${string}` };
      }
    });
  }
}

export function priceFromSqrt(
  sqrtPriceX96: bigint,
  tokenIsToken0: boolean,
  tokenDecimals = 18,
  quoteDecimals = 18,
): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  if (tokenDecimals < 0 || quoteDecimals < 0 || quoteDecimals > 18) return 0n;
  const q192 = 2n ** 192n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  // Uniswap V3 slot0 stores token1/token0 in raw units.
  // Return quote smallest-units per 1 whole token. Human quote price is
  // result / 10^quoteDecimals, which applies 10^(tokenDecimals - quoteDecimals).
  const tokenScale = 10n ** BigInt(tokenDecimals);
  if (tokenIsToken0) return (priceX192 * tokenScale) / q192;
  if (priceX192 === 0n) return 0n;
  return (q192 * tokenScale) / priceX192;
}

export function humanQuotePrice(price: bigint, quoteDecimals = 18): number {
  if (quoteDecimals < 0) return 0;
  return Number(price) / 10 ** quoteDecimals;
}

type LaunchpadStateResult = {
  tokens: TokenRow[];
  feeRouter: FeeRouterState | null;
  launchFee: bigint;
  deployed: boolean;
  /** Factories of earlier suites whose token list could not be read in full. Absent when complete. */
  incompleteSuites?: Address[];
};

/** One suite's state. `count` is the factory's token count, or null when it could not be read. */
type SuiteStateResult = Pick<LaunchpadStateResult, "tokens" | "feeRouter" | "launchFee"> & { count: bigint | null };

const DEFAULT_LAUNCH_FEE = 10n ** 16n;
/** How long to wait for an earlier suite once the current one is read, before using its last known tokens. */
const LEGACY_GRACE_MS = 2_500;
const legacyTokensCache = new Map<string, TokenRow[]>();

const launchpadStateInflight = new Map<ChainKey, Promise<LaunchpadStateResult>>();

export async function readLaunchpadState(chainKey: ChainKey): Promise<LaunchpadStateResult> {
  const empty: LaunchpadStateResult = { tokens: [], feeRouter: null, launchFee: DEFAULT_LAUNCH_FEE, deployed: false };
  if (!contractsReady(chainKey)) return empty;

  const pending = launchpadStateInflight.get(chainKey);
  if (pending) return pending;

  const task = (async (): Promise<LaunchpadStateResult> => {
    const currentRead = readSuiteState(chainKey, CURRENT_SUITE);
    const [current, ...legacy] = await Promise.all([
      currentRead,
      ...LEGACY_SUITES.map((suite) => readLegacySuiteTokens(chainKey, suite, currentRead)),
    ]);
    const { tokens, feeRouter, launchFee } = current;
    if (legacy.length === 0) return { tokens, feeRouter, launchFee, deployed: true };
    const incompleteSuites = LEGACY_SUITES.filter((_, index) => !legacy[index].complete).map((suite) => suite.factory);
    return {
      tokens: mergeSuiteTokens([tokens, ...legacy.map((row) => row.tokens)]),
      feeRouter,
      launchFee,
      deployed: true,
      ...(incompleteSuites.length > 0 ? { incompleteSuites } : {}),
    };
  })().finally(() => {
    launchpadStateInflight.delete(chainKey);
  });

  launchpadStateInflight.set(chainKey, task);
  return task;
}

/** Merges token lists by address (earlier lists win) in launch order, oldest first like a single factory's list. */
export function mergeSuiteTokens(lists: readonly (readonly TokenRow[])[]): TokenRow[] {
  const merged = new Map<string, TokenRow>();
  for (const token of lists.flat()) {
    const key = token.address.toLowerCase();
    if (!merged.has(key)) merged.set(key, token);
  }
  return [...merged.values()].sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? -1 : 1));
}

/**
 * Tokens of an earlier suite. Never throws and only waits LEGACY_GRACE_MS past the current suite's read,
 * so a failing or hanging legacy read cannot take the current suite down. Rows that could not be
 * refreshed come from the last good read.
 */
async function readLegacySuiteTokens(
  chainKey: ChainKey,
  suite: ProtocolSuite,
  currentRead: Promise<unknown>,
): Promise<{ tokens: TokenRow[]; complete: boolean }> {
  const key = `${chainKey}:${suite.factory.toLowerCase()}`;
  const read = readSuiteState(chainKey, suite)
    .then((state) => {
      const tokens = mergeSuiteTokens([state.tokens, legacyTokensCache.get(key) ?? []]);
      legacyTokensCache.set(key, tokens);
      return { tokens, complete: state.count !== null && BigInt(tokens.length) >= state.count };
    })
    .catch(() => null);
  const deadline = currentRead
    .catch(() => undefined)
    .then(() => new Promise<null>((resolve) => setTimeout(() => resolve(null), LEGACY_GRACE_MS)));
  const result = await Promise.race([read, deadline]);
  return result ?? { tokens: legacyTokensCache.get(key) ?? [], complete: false };
}

/** Reads one suite's tokens, plus launch fee and fee router totals when it is the current suite. */
async function readSuiteState(chainKey: ChainKey, suite: ProtocolSuite): Promise<SuiteStateResult> {
  const client = clientFor(CHAINS[chainKey]);
  const launchpad = suite.factory;
  const feeRouter = suite.feeRouter;
  const cacheKey = `${chainKey}:${launchpad.toLowerCase()}`;

  const headerCalls = [
    { target: launchpad, callData: encodeFunctionData({ abi: launchpadAbi, functionName: "tokenCount" }) },
    { target: launchpad, callData: encodeFunctionData({ abi: launchpadAbi, functionName: "launchFeeOKB" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "mainToken" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "mainTokenLocked" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "platformTreasury" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "pendingBuybackOKB" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "totalFeesCollected" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "totalCreatorFeesAccrued" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "totalTreasuryFeesAccrued" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "totalOkbSpentOnBuybacks" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "totalMainTokenBurned" }) },
    { target: feeRouter, callData: encodeFunctionData({ abi: feeRouterAbi, functionName: "treasuryFees" }) },
  ];
  const header = await multicall(client, suite.legacy ? headerCalls.slice(0, 1) : headerCalls);

  const read = <T,>(index: number, abi: typeof launchpadAbi | typeof feeRouterAbi, name: string): T | null => {
    const row = header[index];
    if (!row?.success || !row.returnData || row.returnData === "0x") return null;
    try {
      return decodeFunctionResult({ abi, functionName: name as never, data: row.returnData }) as T;
    } catch {
      return null;
    }
  };

  const tokenCount = read<bigint>(0, launchpadAbi, "tokenCount");
  const count = tokenCount ?? 0n;
  const launchFee = read<bigint>(1, launchpadAbi, "launchFeeOKB") ?? DEFAULT_LAUNCH_FEE;
  const mainToken = (read<Address>(2, feeRouterAbi, "mainToken") ?? "0x0000000000000000000000000000000000000000") as Address;
  const hasMainToken = mainToken !== "0x0000000000000000000000000000000000000000";

  const cached = discoveryCache.get(cacheKey);
  let infos: Array<{ address: Address; info: TokenInfo }> = [];
  if (cached && cached.count === count && cached.infos.length === Number(count)) {
    infos = cached.infos;
  } else {
    const tokenCalls = [];
    for (let i = 0n; i < count; i++) {
      tokenCalls.push({
        target: launchpad,
        callData: encodeFunctionData({ abi: launchpadAbi, functionName: "tokenAt", args: [i] }),
      });
    }
    const tokenAddrsRaw = await multicall(client, tokenCalls);
    const addresses: Address[] = [];
    tokenAddrsRaw.forEach((row) => {
      if (!row.success) return;
      try {
        addresses.push(decodeFunctionResult({ abi: launchpadAbi, functionName: "tokenAt", data: row.returnData }) as Address);
      } catch {
        /* skip */
      }
    });

    const infoRows = await multicall(
      client,
      addresses.map((address) => ({
        target: launchpad,
        callData: encodeFunctionData({ abi: launchpadAbi, functionName: "getTokenInfo", args: [address] }),
      })),
    );

    infoRows.forEach((row, index) => {
      if (!row.success || !row.returnData || row.returnData === "0x") return;
      try {
        const info = decodeFunctionResult({ abi: launchpadAbi, functionName: "getTokenInfo", data: row.returnData }) as TokenInfo;
        infos.push({ address: addresses[index], info });
      } catch {
        /* skip broken rows */
      }
    });
    if (infos.length === Number(count)) discoveryCache.set(cacheKey, { count, infos });
  }

  const marketCalls = infos.flatMap(({ address, info }) => [
    { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "totalSupply" }) },
    { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "decimals" }) },
    { target: info.pool, callData: encodeFunctionData({ abi: poolAbi, functionName: "slot0" }) },
    { target: info.pool, callData: encodeFunctionData({ abi: poolLiquidityAbi, functionName: "liquidity" }) },
    {
      target: (info.quote || WOKB_ADDRESS) as Address,
      callData: encodeFunctionData({
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [info.pool],
      }),
    },
    { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [info.pool] }) },
  ]);
  // Batch mainToken.totalSupply into the same multicall instead of a separate sequential RPC round-trip
  if (hasMainToken) {
    marketCalls.push({
      target: mainToken,
      callData: encodeFunctionData({ abi: erc20Abi, functionName: "totalSupply" }),
    });
  }
  const marketRows = await multicall(client, marketCalls);

  let mainTokenSupply = 0n;
  if (hasMainToken) {
    const supplyRow = marketRows[infos.length * MARKET_CALLS_PER_TOKEN];
    if (supplyRow?.success && supplyRow.returnData && supplyRow.returnData !== "0x") {
      try {
        mainTokenSupply = decodeFunctionResult({
          abi: erc20Abi,
          functionName: "totalSupply",
          data: supplyRow.returnData,
        }) as bigint;
      } catch {
        mainTokenSupply = 0n;
      }
    }
  }

  const feeState: FeeRouterState = {
    mainToken,
    mainTokenLocked: Boolean(read<boolean>(3, feeRouterAbi, "mainTokenLocked")),
    platformTreasury: (read<Address>(4, feeRouterAbi, "platformTreasury") ?? "0x0000000000000000000000000000000000000000") as Address,
    pendingBuybackOKB: read<bigint>(5, feeRouterAbi, "pendingBuybackOKB") ?? 0n,
    totalFeesCollected: read<bigint>(6, feeRouterAbi, "totalFeesCollected") ?? 0n,
    totalCreatorFeesAccrued: read<bigint>(7, feeRouterAbi, "totalCreatorFeesAccrued") ?? 0n,
    totalTreasuryFeesAccrued: read<bigint>(8, feeRouterAbi, "totalTreasuryFeesAccrued") ?? 0n,
    totalOkbSpentOnBuybacks: read<bigint>(9, feeRouterAbi, "totalOkbSpentOnBuybacks") ?? 0n,
    totalMainTokenBurned: read<bigint>(10, feeRouterAbi, "totalMainTokenBurned") ?? 0n,
    treasuryFees: read<bigint>(11, feeRouterAbi, "treasuryFees") ?? 0n,
    mainTokenSupply,
  };

  const tokens: TokenRow[] = [];
  infos.forEach(({ address, info }, index) => {
    const supplyRow = marketRows[index * MARKET_CALLS_PER_TOKEN];
    const decimalsRow = marketRows[index * MARKET_CALLS_PER_TOKEN + 1];
    const slotRow = marketRows[index * MARKET_CALLS_PER_TOKEN + 2];
    const liquidityRow = marketRows[index * MARKET_CALLS_PER_TOKEN + 3];
    const quoteBalanceRow = marketRows[index * MARKET_CALLS_PER_TOKEN + 4];
    if (!supplyRow?.success || !slotRow?.success) return;
    try {
      const totalSupply = decodeFunctionResult({ abi: erc20Abi, functionName: "totalSupply", data: supplyRow.returnData }) as bigint;
      const tokenDecimals =
        decimalsRow?.success && decimalsRow.returnData && decimalsRow.returnData !== "0x"
          ? Number(decodeFunctionResult({ abi: erc20Abi, functionName: "decimals", data: decimalsRow.returnData }))
          : 18;
      const slot0 = decodeFunctionResult({ abi: poolAbi, functionName: "slot0", data: slotRow.returnData }) as readonly [bigint, ...unknown[]];
      const liquidity =
        liquidityRow?.success && liquidityRow.returnData && liquidityRow.returnData !== "0x"
          ? (decodeFunctionResult({ abi: poolLiquidityAbi, functionName: "liquidity", data: liquidityRow.returnData }) as bigint)
          : 0n;
      const poolQuoteBalance =
        quoteBalanceRow?.success && quoteBalanceRow.returnData && quoteBalanceRow.returnData !== "0x"
          ? (decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: quoteBalanceRow.returnData }) as bigint)
          : undefined;
      const tokenBalanceRow = marketRows[index * MARKET_CALLS_PER_TOKEN + 5];
      const poolTokenBalance =
        tokenBalanceRow?.success && tokenBalanceRow.returnData && tokenBalanceRow.returnData !== "0x"
          ? (decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: tokenBalanceRow.returnData }) as bigint)
          : undefined;
      const quoteDecimals = Number(info.quoteDecimals ?? 18);
      const price = priceFromSqrt(slot0[0], info.tokenIsToken0, tokenDecimals, quoteDecimals);
      tokens.push({
        address,
        factory: launchpad,
        creator: info.creator,
        feeRecipient: info.feeRecipient,
        name: info.name,
        symbol: info.symbol,
        metadataURI: info.metadataURI,
        createdAt: info.createdAt,
        pool: info.pool,
        positionId: info.positionId,
        lpNftTokenId: info.positionId,
        startingMcOkb: info.startingMcOkb,
        tokenIsToken0: info.tokenIsToken0,
        quote: (info.quote || "0xe538905cf8410324e03A5A23C1c177a474D59b2b") as Address,
        startingMc: info.startingMc ?? info.startingMcOkb,
        extraTaxBps: Number(info.extraTaxBps ?? 0),
        quoteDecimals,
        quoteSymbol: info.quote ? (quoteByAddress(info.quote)?.symbol ?? "QUOTE") : "OKB",
        tokenDecimals,
        totalSupply,
        price,
        marketCap: (price * totalSupply) / 10n ** BigInt(tokenDecimals),
        volumeOkb: 0n,
        liquidity,
        poolQuoteBalance,
        poolTokenBalance,
        quoteUsd: 0,
        priceUsd: 0,
        marketCapUsd: 0,
        volume24hUsd: 0,
        priceChange24hPct: null,
        txns24h: { buys: 0, sells: 0 },
      });
    } catch {
      /* skip broken rows */
    }
  });

  return { tokens, feeRouter: suite.legacy ? null : feeState, launchFee, count: tokenCount };
}

export async function readTradeTape(chainKey: ChainKey, tokens: TokenRow[]): Promise<TradeTapeItem[]> {
  if (!contractsReady(chainKey) || tokens.length === 0) return [];
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const swapEvent = poolAbi.find((x) => x.type === "event" && x.name === "Swap") as never;

  const perToken = await mapWithConcurrency(tokens, 6, async (token) => {
    const logs = await getLogsChunked<{
      args: { recipient: Address; amount0: bigint; amount1: bigint; sqrtPriceX96: bigint };
      transactionHash: `0x${string}`;
      blockNumber: bigint;
    }>(client, {
      address: token.pool,
      event: swapEvent,
      fromBlock,
      toBlock: latest,
    }).catch(() => []);
    return logs.map((raw): TradeTapeItem => {
      const wokbDelta = token.tokenIsToken0 ? raw.args.amount1 : raw.args.amount0;
      const tokenDelta = token.tokenIsToken0 ? raw.args.amount0 : raw.args.amount1;
      const buy = wokbDelta > 0n;
      return {
        kind: buy ? "buy" : "sell",
        token: token.address,
        trader: raw.args.recipient,
        okb: wokbDelta < 0n ? -wokbDelta : wokbDelta,
        tokens: tokenDelta < 0n ? -tokenDelta : tokenDelta,
        txHash: raw.transactionHash,
        blockNumber: raw.blockNumber,
        sqrtPriceX96: raw.args.sqrtPriceX96,
      };
    });
  });

  return perToken
    .flat()
    .sort((a, b) => Number(b.blockNumber - a.blockNumber))
    .slice(0, 20);
}

export async function readSwapHistory(chainKey: ChainKey, tokens: TokenRow[]): Promise<TradeTapeItem[]> {
  if (!contractsReady(chainKey) || tokens.length === 0) return [];
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const swapEvent = poolAbi.find((x) => x.type === "event" && x.name === "Swap") as never;

  type SwapLog = {
    args: { recipient: Address; amount0: bigint; amount1: bigint; sqrtPriceX96: bigint };
    transactionHash: `0x${string}`;
    blockNumber: bigint;
  };

  const perTokenLogs = await mapWithConcurrency(tokens, 6, async (token) => {
    const logs = await getLogsChunked<SwapLog>(client, {
      address: token.pool,
      event: swapEvent,
      fromBlock,
      toBlock: latest,
    }).catch(() => []);
    return { token, logs };
  });

  const uniqueBlocks = new Set<bigint>();
  for (const { logs } of perTokenLogs) {
    for (const raw of logs) uniqueBlocks.add(raw.blockNumber);
  }

  const blockNums = [...uniqueBlocks];
  const timestamps = await mapWithConcurrency(blockNums, 8, (bn) => getBlockTimestampCached(client, chainKey, bn));
  const stamps = new Map<string, number>();
  blockNums.forEach((bn, idx) => stamps.set(bn.toString(), timestamps[idx] || 0));

  const items: TradeTapeItem[] = [];
  for (const { token, logs } of perTokenLogs) {
    for (const raw of logs) {
      const wokbDelta = token.tokenIsToken0 ? raw.args.amount1 : raw.args.amount0;
      const tokenDelta = token.tokenIsToken0 ? raw.args.amount0 : raw.args.amount1;
      items.push({
        kind: wokbDelta > 0n ? "buy" : "sell",
        token: token.address,
        trader: raw.args.recipient,
        okb: wokbDelta < 0n ? -wokbDelta : wokbDelta,
        tokens: tokenDelta < 0n ? -tokenDelta : tokenDelta,
        txHash: raw.transactionHash,
        blockNumber: raw.blockNumber,
        timestamp: stamps.get(raw.blockNumber.toString()) || 0,
        sqrtPriceX96: raw.args.sqrtPriceX96,
      });
    }
  }
  return items.sort((a, b) => Number(a.blockNumber - b.blockNumber));
}

export function priceFromSwap(token: TokenRow, swap: TradeTapeItem): bigint {
  if (swap.sqrtPriceX96 && swap.sqrtPriceX96 > 0n) {
    return priceFromSqrt(swap.sqrtPriceX96, token.tokenIsToken0, token.tokenDecimals ?? 18, token.quoteDecimals ?? 18);
  }
  if (swap.tokens === 0n) return 0n;
  return (swap.okb * 10n ** 18n) / swap.tokens;
}

export function protocolStatsFrom(tokens: TokenRow[], feeRouter: FeeRouterState | null, swaps: TradeTapeItem[]): ProtocolStats {
  const cutoff = Math.floor(Date.now() / 1000) - 86_400;
  let swapVolume24h = 0n;
  for (const swap of swaps) {
    if ((swap.timestamp || 0) >= cutoff) swapVolume24h += swap.okb;
  }
  const marketVolume24h = tokens.reduce((sum, token) => sum + (token.volumeOkb ?? 0n), 0n);
  const marketTxns24h = tokens.reduce((sum, token) => sum + (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0), 0);
  return {
    tokensLaunched: tokens.length,
    volume24h: marketVolume24h > swapVolume24h ? marketVolume24h : swapVolume24h,
    totalTrades: Math.max(swaps.length, marketTxns24h),
    pendingBuybackOKB: feeRouter?.pendingBuybackOKB ?? 0n,
  };
}

export async function readProtocolStats(chainKey: ChainKey, tokens: TokenRow[], feeRouter: FeeRouterState | null): Promise<ProtocolStats> {
  const empty = { tokensLaunched: 0, volume24h: 0n, totalTrades: 0, pendingBuybackOKB: 0n };
  if (!contractsReady(chainKey)) return empty;
  const swaps = await readSwapHistory(chainKey, tokens).catch(() => []);
  return protocolStatsFrom(tokens, feeRouter, swaps);
}

export async function readBurnTape(chainKey: ChainKey): Promise<BurnTapeItem[]> {
  if (!contractsReady(chainKey)) return [];
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const logs = await getLogsChunked<{ args: { okbSpent: bigint; tokensBurned: bigint }; transactionHash: `0x${string}`; blockNumber: bigint }>(client, {
    address: FEE_ROUTER_ADDRESS as Address,
    event: feeRouterAbi.find((x) => x.type === "event" && x.name === "BuybackAndBurn") as never,
    fromBlock,
    toBlock: latest,
  });
  return logs
    .map((log) => ({
      okbSpent: log.args.okbSpent,
      tokensBurned: log.args.tokensBurned,
      txHash: log.transactionHash,
      blockNumber: log.blockNumber,
    }))
    .sort((a, b) => Number(b.blockNumber - a.blockNumber))
    .slice(0, 20);
}

export async function readHolders(chainKey: ChainKey, token: Address): Promise<{ address: Address; balance: bigint }[]> {
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const logs = await getLogsChunked<{ args: { from: Address; to: Address } }>(client, {
    address: token,
    event: erc20Abi.find((x) => x.type === "event" && x.name === "Transfer") as never,
    fromBlock,
    toBlock: latest,
  });
  const set = new Set<Address>();
  for (const log of logs) {
    if (log.args.from !== "0x0000000000000000000000000000000000000000") set.add(log.args.from);
    if (log.args.to !== "0x0000000000000000000000000000000000000000") set.add(log.args.to);
  }
  const addresses = [...set];
  const rows = await multicall(
    client,
    addresses.map((address) => ({
      target: token,
      callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [address] }),
    })),
  );
  const holders: { address: Address; balance: bigint }[] = [];
  rows.forEach((row, index) => {
    if (!row.success || !row.returnData || row.returnData === "0x") return;
    try {
      const balance = decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: row.returnData }) as bigint;
      if (balance > 0n) holders.push({ address: addresses[index], balance });
    } catch {
      /* skip */
    }
  });
  return holders.sort((a, b) => (a.balance === b.balance ? 0 : a.balance > b.balance ? -1 : 1)).slice(0, 25);
}

const feeRoutedEvent = {
  type: "event",
  name: "FeeRouted",
  inputs: [
    { name: "token", type: "address", indexed: true },
    { name: "feeRecipient", type: "address", indexed: true },
    { name: "totalFee", type: "uint256", indexed: false },
    { name: "creatorShare", type: "uint256", indexed: false },
    { name: "treasuryShare", type: "uint256", indexed: false },
    { name: "buybackShare", type: "uint256", indexed: false },
  ],
} as const;

export async function readOkbBalance(chainKey: ChainKey, account: Address): Promise<bigint> {
  return clientFor(CHAINS[chainKey]).getBalance({ address: account });
}

export async function readTokenBalance(chainKey: ChainKey, token: Address, account: Address): Promise<bigint> {
  return clientFor(CHAINS[chainKey]).readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account],
  });
}

export async function readCreatorFeeShares(
  chainKey: ChainKey,
  recipient: Address,
): Promise<{ token: Address; creatorShare: bigint }[]> {
  if (!contractsReady(chainKey)) return [];
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const logs = await getLogsChunked<{ args: { token: Address; creatorShare: bigint } }>(client, {
    address: LEGACY_SUITES.length > 0 ? ALL_SUITES.map((suite) => suite.feeRouter) : CURRENT_SUITE.feeRouter,
    event: feeRoutedEvent,
    args: { feeRecipient: recipient },
    fromBlock,
    toBlock: latest,
  });
  const totals = new Map<string, bigint>();
  for (const log of logs) {
    const key = log.args.token.toLowerCase();
    totals.set(key, (totals.get(key) ?? 0n) + log.args.creatorShare);
  }
  return [...totals.entries()].map(([token, creatorShare]) => ({ token: token as Address, creatorShare }));
}

export type CreatorOkbFees = {
  /** Sum of the balances that could be read. */
  total: bigint;
  /** One row per fee router with a balance, current suite first. */
  rows: { suite: ProtocolSuite; amount: bigint }[];
  /** True when a router could not be read, so total may be too low. */
  failed: boolean;
};

/** Claimable OKB creator fees on every suite's fee router. Throws only when no router could be read. */
export async function readCreatorFees(
  chainKey: ChainKey,
  account: Address,
  blockNumber?: bigint,
): Promise<CreatorOkbFees> {
  if (!contractsReady(chainKey)) return { total: 0n, rows: [], failed: false };
  const client = clientFor(CHAINS[chainKey]);
  const results = await Promise.allSettled(
    ALL_SUITES.map((suite) =>
      client.readContract({
        address: suite.feeRouter,
        abi: feeRouterAbi,
        functionName: "creatorFees",
        args: [account],
        ...(blockNumber !== undefined ? { blockNumber } : {}),
      }),
    ),
  );
  const rows: CreatorOkbFees["rows"] = [];
  let failures = 0;
  results.forEach((result, index) => {
    if (result.status === "rejected") failures += 1;
    else if (result.value > 0n) rows.push({ suite: ALL_SUITES[index], amount: result.value });
  });
  if (failures === results.length) throw (results[0] as PromiseRejectedResult).reason;
  return { total: rows.reduce((sum, row) => sum + row.amount, 0n), rows, failed: failures > 0 };
}

export async function quoteSwap(
  chainKey: ChainKey,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
): Promise<bigint> {
  const chain = CHAINS[chainKey];
  if (!chain.quoterV2 || amountIn <= 0n) return 0n;
  const client = clientFor(chain);
  const { result } = await client.simulateContract({
    address: chain.quoterV2,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
  });
  return result[0];
}

export function getPublicClient(chainKey: ChainKey) {
  return clientFor(CHAINS[chainKey]);
}

export type CreatorQuoteFeeRow = {
  /** Suite whose fee router holds this balance. */
  suite: ProtocolSuite;
  address: Address;
  symbol: string;
  decimals: number;
  amount: bigint;
};

export type CreatorQuoteFeesResult = {
  rows: CreatorQuoteFeeRow[];
  failed: boolean;
};

const creatorQuoteFeesInflight = new Map<string, Promise<CreatorQuoteFeesResult>>();

function nonOkbQuoteAssets(): { address: Address; symbol: string; decimals: number }[] {
  const seen = new Set<string>();
  const list: { address: Address; symbol: string; decimals: number }[] = [];
  for (const q of QUOTE_ASSETS) {
    if (q.kind === "okb") continue;
    const key = q.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ address: q.address, symbol: q.symbol, decimals: q.decimals });
  }
  return list;
}

/**
 * Reads all non-OKB ERC-20 creator fee balances for `account` in a single Multicall3.aggregate3 call,
 * with one row per fee router and quote.
 * Deduplicates concurrent in-flight requests and bounds failures to a single attempt (no per-quote retry storm).
 */
export async function readCreatorQuoteFees(
  chainKey: ChainKey,
  account: Address,
  blockNumber?: bigint,
): Promise<CreatorQuoteFeesResult> {
  if (!FEE_ROUTER_ADDRESS) return { rows: [], failed: false };
  const cacheKey = `${chainKey}:${account.toLowerCase()}:${blockNumber !== undefined ? blockNumber.toString() : "latest"}`;
  const existing = creatorQuoteFeesInflight.get(cacheKey);
  if (existing) return existing;

  const job = (async (): Promise<CreatorQuoteFeesResult> => {
    const quotes = ALL_SUITES.flatMap((suite) => nonOkbQuoteAssets().map((quote) => ({ suite, ...quote })));
    if (quotes.length === 0) return { rows: [], failed: false };
    const client = getPublicClient(chainKey);
    try {
      const results = await multicall(
        client,
        quotes.map((q) => ({
          target: q.suite.feeRouter,
          callData: encodeFunctionData({
            abi: feeRouterAbi,
            functionName: "creatorFeesQuote",
            args: [account, q.address],
          }),
        })),
        blockNumber,
      );
      const rows: CreatorQuoteFeeRow[] = [];
      let failed = results.length < quotes.length;
      for (let i = 0; i < quotes.length; i++) {
        const res = results[i];
        if (!res?.success || !res.returnData || res.returnData === "0x") {
          failed = true;
          continue;
        }
        try {
          const amount = decodeFunctionResult({
            abi: feeRouterAbi,
            functionName: "creatorFeesQuote",
            data: res.returnData,
          }) as bigint;
          if (amount > 0n) {
            rows.push({ ...quotes[i], amount });
          }
        } catch {
          failed = true;
        }
      }
      return { rows, failed };
    } catch {
      return { rows: [], failed: true };
    }
  })().finally(() => {
    creatorQuoteFeesInflight.delete(cacheKey);
  });

  creatorQuoteFeesInflight.set(cacheKey, job);
  return job;
}
