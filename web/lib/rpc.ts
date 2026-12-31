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
import { noteOfficialToken } from "./impersonation";
import { quoteByAddress , QUOTE_ASSETS} from "./quotes";
import { ownRpcRules } from "./rpcRest";
import { ALL_SUITES, CURRENT_SUITE, LEGACY_SUITES, takesPairCoins, type ProtocolSuite } from "./suites";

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
  /** Extra decimal places carried by `price` beyond quoteDecimals. Absent on snapshots saved before this scale existed. Market cap stays in raw quote units. */
  pricePrecision?: number;
  marketCap: bigint;
  volumeOkb: bigint;
  liquidity: bigint;
  /** Quote asset (OKB/WOKB or the ERC-20 quote) actually held by the pool, in quote units. */
  poolQuoteBalance?: bigint;
  /** The launched token held by the pool, in token units. Part of the pool, but not money someone put in. */
  poolTokenBalance?: bigint;
  /** True when the price was not read yet, so price, supply and market cap are 0. */
  unread?: true;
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

/** Launched tokens by position in the factory's list, keyed by chain and factory. */
const discoveryCache = new Map<string, Array<{ address: Address; info: TokenInfo } | undefined>>();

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
  return [...new Set(urls)].map((url) => http(url, { timeout: RPC_TIMEOUT_MS, retryCount: 0, ...(url.includes("/api/rpc?") ? ownRpcRules() : {}) }));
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

/** Calls per multicall: about 70 KB, which fits /api/rpc's body limit and the gas limit of public nodes. */
export const MULTICALL_CHUNK = 150;
const MULTICALL_CONCURRENCY = 6;
/** Up to this many calls are asked one by one after a multicall failed. */
const MAX_SINGLE_CALLS = 24;

type MulticallRow = { success: boolean; returnData: `0x${string}` };

/** True when the node did not answer at all. Asking again in smaller pieces would only multiply the load. */
export function nodeUnreachable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 8; depth += 1) {
    const { name, status, cause } = current as { name?: string; status?: number; cause?: unknown };
    if (name === "TimeoutError") return true;
    // 400 and 413 can mean "this request is too big", so a smaller one may work.
    if (name === "HttpRequestError") return status !== 400 && status !== 413;
    current = cause;
  }
  return false;
}

/** Extra requests per minute for asking again in smaller pieces, so a node that answers nonsense gets no flood. */
const EXTRA_READS_PER_MINUTE = 1_000;
let extraReads = { from: 0, count: 0 };
export function allowExtraReads(count: number): boolean {
  if (Date.now() - extraReads.from >= 60_000) extraReads = { from: Date.now(), count: 0 };
  if (extraReads.count + count > EXTRA_READS_PER_MINUTE) return false;
  extraReads.count += count;
  return true;
}

/** Reads many contracts in bounded pieces. A call that could not be read comes back as unsuccessful. */
export async function multicall(
  client: PublicClient,
  calls: { target: Address; callData: `0x${string}` }[],
  blockNumber?: bigint,
): Promise<readonly MulticallRow[]> {
  if (calls.length === 0) return [];
  if (calls.length > MULTICALL_CHUNK) {
    const chunks: (typeof calls)[] = [];
    for (let i = 0; i < calls.length; i += MULTICALL_CHUNK) chunks.push(calls.slice(i, i + MULTICALL_CHUNK));
    return (await mapWithConcurrency(chunks, MULTICALL_CONCURRENCY, (chunk) => multicall(client, chunk, blockNumber))).flat();
  }
  const blockOpt = blockNumber !== undefined ? { blockNumber } : {};
  try {
    return await client.readContract({
      address: MULTICALL3,
      abi: multicall3Abi,
      functionName: "aggregate3",
      args: [calls.map((c) => ({ target: c.target, allowFailure: true, callData: c.callData }))],
      ...blockOpt,
    });
  } catch (error) {
    if (nodeUnreachable(error) || !allowExtraReads(calls.length > MAX_SINGLE_CALLS ? 2 : calls.length)) return calls.map(() => ({ success: false, returnData: "0x" as const }));
    if (calls.length > MAX_SINGLE_CALLS) {
      const middle = calls.length >> 1;
      const first = await multicall(client, calls.slice(0, middle), blockNumber);
      return [...first, ...(await multicall(client, calls.slice(middle), blockNumber))];
    }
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
  // Return quote smallest-units per 1 whole token, times 10^(18-quoteDecimals), so a
  // USDC or BTC pair keeps a price below one raw quote unit. Human quote price is
  // result / 10^18. Rows saved before this scale omit pricePrecision and stay in raw units.
  const extra = 18 - quoteDecimals;
  const tokenScale = 10n ** BigInt(tokenDecimals + extra);
  if (tokenIsToken0) return (priceX192 * tokenScale) / q192;
  if (priceX192 === 0n) return 0n;
  return (q192 * tokenScale) / priceX192;
}

/** Extra decimal places stored on a freshly read `price`. 0 when the quote already has 18 decimals. */
export function pricePrecisionFor(quoteDecimals: number): number {
  return quoteDecimals >= 0 && quoteDecimals < 18 ? 18 - quoteDecimals : 0;
}

/**
 * What the whole supply is worth in raw units of the pair coin. Read from the pool price itself: one token
 * of a USDC pair is worth about 3 raw units, so going through a whole number per token loses a third.
 */
export function marketCapFromSqrt(sqrtPriceX96: bigint, tokenIsToken0: boolean, totalSupply: bigint): bigint {
  if (sqrtPriceX96 <= 0n) return 0n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  return tokenIsToken0 ? (priceX192 * totalSupply) / 2n ** 192n : (totalSupply * 2n ** 192n) / priceX192;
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
  /** Factories whose token list could not be read in full. Absent when complete. */
  incompleteSuites?: Address[];
  /** True while there are launches this server has not read yet. The next read continues. */
  catchingUp?: boolean;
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
    // "No launches yet" and "couldn't ask" are different answers. Only the factory's own count is the first one.
    if (current.count === null && tokens.length === 0 && legacy.every((row) => row.tokens.length === 0)) throw new Error("The token list could not be read");
    const catchingUp = current.count !== null && current.count <= BigInt(MAX_LISTED_TOKENS) && BigInt(tokens.length) < current.count;
    if (legacy.length === 0) return { tokens, feeRouter, launchFee, deployed: true, catchingUp };
    const incompleteSuites = [
      ...(current.count === null ? [CURRENT_SUITE.factory] : []),
      ...LEGACY_SUITES.filter((_, index) => !legacy[index].complete).map((suite) => suite.factory),
    ];
    return {
      tokens: mergeSuiteTokens([tokens, ...legacy.map((row) => row.tokens)]),
      feeRouter,
      launchFee,
      deployed: true,
      catchingUp: catchingUp || incompleteSuites.length > 0,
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

/** A node that reports an absurd token count must not make the site ask for millions of tokens. */
const MAX_LISTED_TOKENS = 50_000;
/** A new server finds this many launches per read, so its first answer comes quickly. The next reads add the rest. */
const MAX_NEW_TOKENS_PER_READ = 1_500;
/** Prices read per refresh for one factory. With more launches than this, quiet tokens take turns. */
export const MARKET_READS_PER_PASS = 600;
const NEWEST_EVERY_PASS = 150;
const LARGEST_EVERY_PASS = 200;
const MAX_WATCHED = 100;

type DiscoveredToken = { address: Address; info: TokenInfo };

/** Last price read of each token, by address. `at` is 0 for a token that was never read. */
const lastRows = new Map<string, { row: TokenRow; at: number }>();
/** Tokens somebody opened lately. They are refreshed on every pass. */
const watchedTokens = new Map<string, true>();

export function watchToken(address: string): void {
  const key = address.toLowerCase();
  watchedTokens.delete(key);
  watchedTokens.set(key, true);
  if (watchedTokens.size > MAX_WATCHED) watchedTokens.delete(watchedTokens.keys().next().value!);
}

/** Launches are permanent and only added at the end, so each one is read from the factory once. */
async function discoverTokens(client: PublicClient, launchpad: Address, cacheKey: string, count: bigint): Promise<DiscoveredToken[]> {
  const known = discoveryCache.get(cacheKey) ?? [];
  discoveryCache.set(cacheKey, known);
  const total = count > BigInt(MAX_LISTED_TOKENS) ? MAX_LISTED_TOKENS : Number(count);
  const missing: number[] = [];
  // From both ends: the oldest launches are the established ones, the newest are what people look for.
  for (let low = 0, high = total - 1; low <= high && missing.length < MAX_NEW_TOKENS_PER_READ; low += 1, high -= 1) {
    if (!known[low]) missing.push(low);
    if (high !== low && !known[high]) missing.push(high);
  }
  if (missing.length > 0) {
    const addressRows = await multicall(
      client,
      missing.map((i) => ({ target: launchpad, callData: encodeFunctionData({ abi: launchpadAbi, functionName: "tokenAt", args: [BigInt(i)] }) })),
    );
    const found: { index: number; address: Address }[] = [];
    addressRows.forEach((row, n) => {
      if (!row.success) return;
      try {
        found.push({
          index: missing[n]!,
          address: decodeFunctionResult({ abi: launchpadAbi, functionName: "tokenAt", data: row.returnData }) as Address,
        });
      } catch {
        /* asked again on the next read */
      }
    });
    const infos = await readTokenInfos(client, launchpad, found.map((f) => f.address));
    found.forEach((f, n) => {
      const info = infos[n];
      if (info) known[f.index] = { address: f.address, info };
    });
  }
  return known.filter((entry): entry is DiscoveredToken => Boolean(entry));
}

async function readTokenInfos(client: PublicClient, launchpad: Address, addresses: Address[]): Promise<(TokenInfo | null)[]> {
  const rows = await multicall(
    client,
    addresses.map((address) => ({
      target: launchpad,
      callData: encodeFunctionData({ abi: launchpadAbi, functionName: "getTokenInfo", args: [address] }),
    })),
  );
  return rows.map((row) => {
    if (!row.success || !row.returnData || row.returnData === "0x") return null;
    try {
      return decodeFunctionResult({ abi: launchpadAbi, functionName: "getTokenInfo", data: row.returnData }) as TokenInfo;
    } catch {
      return null;
    }
  });
}

/** Times the market cap grew since launch. Comparable between tokens with different quote assets. */
function growth(row: TokenRow): number {
  return row.startingMc > 0n ? Number((row.marketCap * 1_000n) / row.startingMc) : 0;
}

/** Which tokens get a price read now: opened, newest and largest ones always, the others in turn. */
function tokensToRead(infos: DiscoveredToken[]): DiscoveredToken[] {
  if (infos.length <= MARKET_READS_PER_PASS) return infos;
  const picked = new Map<string, DiscoveredToken>();
  const add = (entry: DiscoveredToken) => picked.set(entry.address.toLowerCase(), entry);
  for (const entry of infos.slice(-NEWEST_EVERY_PASS)) add(entry);
  const rest = infos.map((entry) => ({ entry, last: lastRows.get(entry.address.toLowerCase()) }));
  for (const { entry } of rest) if (watchedTokens.has(entry.address.toLowerCase())) add(entry);
  rest
    .filter((r) => r.last)
    .sort((a, b) => growth(b.last!.row) - growth(a.last!.row))
    .slice(0, LARGEST_EVERY_PASS)
    .forEach((r) => add(r.entry));
  // Longest ago first. The sort is stable, so on a first read the oldest launches come first.
  rest.sort((a, b) => (a.last?.at ?? 0) - (b.last?.at ?? 0));
  for (const { entry } of rest) {
    if (picked.size >= MARKET_READS_PER_PASS) break;
    add(entry);
  }
  return [...picked.values()];
}

/** Row for a token whose price was not read yet: a price of 0 is shown as unknown. */
function unreadRow({ address, info }: DiscoveredToken, launchpad: Address): TokenRow {
  return { ...baseRow(address, info, launchpad), tokenDecimals: 18, totalSupply: 0n, price: 0n, marketCap: 0n, liquidity: 0n, unread: true };
}

function baseRow(address: Address, info: TokenInfo, launchpad: Address) {
  return {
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
    quote: (info.quote || WOKB_ADDRESS) as Address,
    startingMc: info.startingMc ?? info.startingMcOkb,
    extraTaxBps: Number(info.extraTaxBps ?? 0),
    quoteDecimals: Number(info.quoteDecimals ?? 18),
    quoteSymbol: info.quote ? (quoteByAddress(info.quote)?.symbol ?? "QUOTE") : "OKB",
    volumeOkb: 0n,
    quoteUsd: 0,
    priceUsd: 0,
    marketCapUsd: 0,
    volume24hUsd: 0,
    priceChange24hPct: null,
    txns24h: { buys: 0, sells: 0 },
  };
}

/** Current price, liquidity and pool balances. Tokens that could not be read are left out. */
async function readMarkets(client: PublicClient, launchpad: Address, infos: DiscoveredToken[]): Promise<TokenRow[]> {
  const marketRows = await multicall(
    client,
    infos.flatMap(({ address, info }) => [
      { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "totalSupply" }) },
      { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "decimals" }) },
      { target: info.pool, callData: encodeFunctionData({ abi: poolAbi, functionName: "slot0" }) },
      { target: info.pool, callData: encodeFunctionData({ abi: poolLiquidityAbi, functionName: "liquidity" }) },
      { target: (info.quote || WOKB_ADDRESS) as Address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [info.pool] }) },
      { target: address, callData: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [info.pool] }) },
    ]),
  );
  const tokens: TokenRow[] = [];
  infos.forEach(({ address, info }, index) => {
    const at = (offset: number) => marketRows[index * MARKET_CALLS_PER_TOKEN + offset];
    const [supplyRow, decimalsRow, slotRow, liquidityRow, quoteBalanceRow, tokenBalanceRow] = [at(0), at(1), at(2), at(3), at(4), at(5)];
    const readable = (row: MulticallRow | undefined): row is MulticallRow => Boolean(row?.success && row.returnData && row.returnData !== "0x");
    if (!readable(supplyRow) || !readable(slotRow)) return;
    try {
      const totalSupply = decodeFunctionResult({ abi: erc20Abi, functionName: "totalSupply", data: supplyRow.returnData }) as bigint;
      const tokenDecimals = readable(decimalsRow)
        ? Number(decodeFunctionResult({ abi: erc20Abi, functionName: "decimals", data: decimalsRow.returnData }))
        : 18;
      const slot0 = decodeFunctionResult({ abi: poolAbi, functionName: "slot0", data: slotRow.returnData }) as readonly [bigint, ...unknown[]];
      const balance = (row: MulticallRow | undefined) =>
        readable(row) ? (decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: row.returnData }) as bigint) : undefined;
      const base = baseRow(address, info, launchpad);
      const price = priceFromSqrt(slot0[0], info.tokenIsToken0, tokenDecimals, base.quoteDecimals);
      const pricePrecision = pricePrecisionFor(base.quoteDecimals);
      const row: TokenRow = {
        ...base,
        tokenDecimals,
        totalSupply,
        price,
        ...(pricePrecision > 0 ? { pricePrecision } : {}),
        marketCap: marketCapFromSqrt(slot0[0], info.tokenIsToken0, totalSupply),
        liquidity: readable(liquidityRow)
          ? (decodeFunctionResult({ abi: poolLiquidityAbi, functionName: "liquidity", data: liquidityRow.returnData }) as bigint)
          : 0n,
        poolQuoteBalance: balance(quoteBalanceRow),
        poolTokenBalance: balance(tokenBalanceRow),
      };
      tokens.push(row);
      lastRows.set(address.toLowerCase(), { row, at: Date.now() });
    } catch {
      /* skip broken rows */
    }
  });
  return tokens;
}

/** One token straight from its factory, in two calls. Null when no known factory launched it or it could not be read. */
export async function readLaunchedToken(chainKey: ChainKey, address: Address): Promise<TokenRow | null> {
  if (!contractsReady(chainKey)) return null;
  const client = clientFor(CHAINS[chainKey]);
  for (const suite of ALL_SUITES) {
    const [info] = await readTokenInfos(client, suite.factory, [address]);
    if (!info || !(info.createdAt > 0n)) continue;
    const [row] = await readMarkets(client, suite.factory, [{ address, info }]);
    return row ?? null;
  }
  return null;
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
  // Also reached in the browser when the site's own list is unavailable.
  if (!suite.legacy) noteOfficialToken(mainToken);

  const infos = await discoverTokens(client, launchpad, cacheKey, count);
  const due = tokensToRead(infos);
  const [marketTokens, supplyRows] = await Promise.all([
    readMarkets(client, launchpad, due),
    hasMainToken
      ? multicall(client, [{ target: mainToken, callData: encodeFunctionData({ abi: erc20Abi, functionName: "totalSupply" }) }])
      : Promise.resolve([]),
  ]);

  let mainTokenSupply = 0n;
  if (hasMainToken) {
    const supplyRow = supplyRows[0];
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

  const seen = new Map(marketTokens.map((row) => [row.address.toLowerCase(), row]));
  const attempted = new Set(due.map((entry) => entry.address.toLowerCase()));
  const tokens: TokenRow[] = [];
  for (const entry of infos) {
    const key = entry.address.toLowerCase();
    const row = seen.get(key) ?? lastRows.get(key)?.row;
    if (row) tokens.push(row);
    // Not read yet because there are many launches. A token that was asked for and failed is left out, as before.
    else if (!attempted.has(key)) tokens.push(unreadRow(entry, launchpad));
  }

  // Without the first read the totals are not zero but unknown.
  const routerRead = read<Address>(2, feeRouterAbi, "mainToken") !== null;
  return { tokens, feeRouter: suite.legacy || !routerRead ? null : feeState, launchFee, count: tokenCount };
}

export async function readTradeTape(chainKey: ChainKey, tokens: TokenRow[]): Promise<TradeTapeItem[]> {
  if (!contractsReady(chainKey) || tokens.length === 0) return [];
  const client = clientFor(CHAINS[chainKey]);
  const latest = await client.getBlockNumber();
  const fromBlock = recentFromBlock(latest);
  const swapEvent = poolAbi.find((x) => x.type === "event" && x.name === "Swap") as never;

  // One request covers many pools. Asking per pool would cost every visitor hundreds of requests.
  const pools = busiestTokens(tokens, MAX_TAPE_POOLS);
  const byPool = new Map(pools.map((token) => [token.pool.toLowerCase(), token]));
  const logs = await getLogsChunked<{
    address: Address;
    args: { recipient: Address; amount0: bigint; amount1: bigint; sqrtPriceX96: bigint };
    transactionHash: `0x${string}`;
    blockNumber: bigint;
  }>(client, {
    address: pools.map((token) => token.pool).sort(),
    event: swapEvent,
    fromBlock,
    toBlock: latest,
  }).catch(() => []);

  return logs
    .flatMap((raw): TradeTapeItem[] => {
      const token = byPool.get(raw.address.toLowerCase());
      if (!token) return [];
      const wokbDelta = token.tokenIsToken0 ? raw.args.amount1 : raw.args.amount0;
      const tokenDelta = token.tokenIsToken0 ? raw.args.amount0 : raw.args.amount1;
      return [
        {
          kind: wokbDelta > 0n ? "buy" : "sell",
          token: token.address,
          trader: raw.args.recipient,
          okb: wokbDelta < 0n ? -wokbDelta : wokbDelta,
          tokens: tokenDelta < 0n ? -tokenDelta : tokenDelta,
          txHash: raw.transactionHash,
          blockNumber: raw.blockNumber,
          sqrtPriceX96: raw.args.sqrtPriceX96,
        },
      ];
    })
    .sort((a, b) => Number(b.blockNumber - a.blockNumber))
    .slice(0, 20);
}

/** /api/rpc accepts up to 100 addresses in one log search. */
const MAX_TAPE_POOLS = 100;

/** Tokens most likely to have trades: by 24 hour trades, then newest. */
function busiestTokens(tokens: TokenRow[], limit: number): TokenRow[] {
  if (tokens.length <= limit) return tokens;
  const trades = (t: TokenRow) => t.txns24h.buys + t.txns24h.sells;
  return [...tokens].sort((a, b) => trades(b) - trades(a) || Number(b.createdAt - a.createdAt)).slice(0, limit);
}

export async function readSwapHistory(chainKey: ChainKey, tokens: TokenRow[], strict = false): Promise<TradeTapeItem[]> {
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
    }).catch((error: unknown) => {
      if (strict) throw error;
      return [];
    });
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

/** Price of one token after a swap, in the pair coin with 18 decimals whatever its own decimals are. */
export function price18FromSwap(token: TokenRow, swap: TradeTapeItem): bigint {
  const quoteDecimals = token.quoteDecimals ?? 18;
  const extra = Math.max(0, 18 - quoteDecimals);
  if (swap.sqrtPriceX96 && swap.sqrtPriceX96 > 0n) {
    // priceFromSqrt already stores 18-decimal quote units.
    return priceFromSqrt(swap.sqrtPriceX96, token.tokenIsToken0, token.tokenDecimals ?? 18, quoteDecimals);
  }
  if (swap.tokens === 0n) return 0n;
  return (swap.okb * 10n ** BigInt((token.tokenDecimals ?? 18) + extra)) / swap.tokens;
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

function nonOkbQuoteAssets(suite: ProtocolSuite): { address: Address; symbol: string; decimals: number }[] {
  const seen = new Set<string>();
  const list: { address: Address; symbol: string; decimals: number }[] = [];
  for (const q of QUOTE_ASSETS) {
    if (q.kind === "okb" || (q.kind === "coin" && !takesPairCoins(suite))) continue;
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
    const quotes = ALL_SUITES.flatMap((suite) => nonOkbQuoteAssets(suite).map((quote) => ({ suite, ...quote })));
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
