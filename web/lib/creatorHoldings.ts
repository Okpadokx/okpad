/**
 * Creator launch buy and current holdings (plan item 22).
 *
 * The launch transaction can include an initial buy by the creator. The factory emits
 * InitialBuy (OKB pairs) or InitialQuoteBuy (ERC-20 quote pairs) in that transaction.
 * The launch block is found by a bounded search on block timestamps using the token's on-chain
 * createdAt, then the factory logs in a small window around it are decoded. When that log is not
 * found the launch buy is reported as unknown, never as zero.
 */
import {
  decodeEventLog,
  erc20Abi,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { launchpadAbi } from "./abi";
import { ZERO_ADDRESS } from "./config";
import { withDeadline } from "./deadline";
import { ALL_SUITES, findSuite } from "./suites";

const INITIAL_BUY_EVENTS = [
  parseAbiItem("event InitialBuy(address indexed token, address indexed buyer, uint256 okbIn, uint256 tokensOut)"),
  parseAbiItem("event InitialQuoteBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 tokensOut)"),
] as const;

const TOKEN_LAUNCHED = parseAbiItem(
  "event TokenLaunched(address indexed token, address indexed creator, address indexed feeRecipient, address pool, uint256 positionId, uint256 startingMcOkb, string name, string symbol, string metadataURI)",
);

export interface CreatorHoldings {
  token: Address;
  creator: Address;
  /** Whether the launch transaction included a creator buy. Null when that transaction could not be found. */
  boughtAtLaunch: boolean | null;
  /** Tokens the creator received from the launch buy (0 when there was none). */
  launchBuyTokens: string;
  /** Amount paid for the launch buy, in the quote asset's smallest unit. */
  launchBuyPaid: string;
  launchTxHash: Hex | null;
  /** Creator's current token balance. */
  currentBalance: string;
  totalSupply: string;
  /** Share of total supply the creator holds now, in basis points. */
  currentShareBps: number;
  /** Share of total supply bought at launch, in basis points. */
  launchBuyShareBps: number;
  /** Other wallets that bought within EARLY_BLOCKS of the launch. Null when that could not be read. */
  earlyBuyers: { wallets: number; tokens: string; shareBps: number; blocks: number } | null;
}

/** The launch block and the ones right after it. Buying this early takes a program, not a person. */
export const EARLY_BLOCKS = 5;

type TransferRow = { transactionHash: Hex | null; args: { from?: Address; to?: Address; value?: bigint } };

/**
 * Wallets that ended these blocks holding tokens from the pool. Counting what each wallet kept, instead of
 * every transfer out of the pool, leaves out routers that only pass tokens on.
 */
export function earlyBuyersFrom(
  transfers: readonly TransferRow[],
  launch: { txHash: Hex; pool: Address; notBuyers: readonly string[] },
): { wallets: number; tokens: bigint } {
  const skip = new Set([launch.pool, ZERO_ADDRESS, ...launch.notBuyers].map((a) => a.toLowerCase()));
  const kept = new Map<string, bigint>();
  const fromPool = new Set(
    transfers.filter((t) => t.args.from?.toLowerCase() === launch.pool.toLowerCase()).map((t) => t.transactionHash),
  );
  for (const { transactionHash, args } of transfers) {
    if (transactionHash === launch.txHash || !fromPool.has(transactionHash) || !args.from || !args.to || !args.value) continue;
    const from = args.from.toLowerCase();
    const to = args.to.toLowerCase();
    kept.set(from, (kept.get(from) ?? 0n) - args.value);
    kept.set(to, (kept.get(to) ?? 0n) + args.value);
  }
  let wallets = 0;
  let tokens = 0n;
  for (const [wallet, amount] of kept) {
    if (amount <= 0n || skip.has(wallet)) continue;
    wallets += 1;
    tokens += amount;
  }
  return { wallets, tokens };
}

/** Public X Layer nodes answer eth_getLogs for at most 100 blocks at a time. */
const LOG_WINDOW = 90n;
const MAX_ESTIMATES = 6;
const MAX_BLOCK_READS = 30;

/**
 * Narrows the first block with timestamp >= target to a range short enough for one log query.
 * X Layer block times are close to even, so estimating by time usually takes two steps. After
 * a few estimates it halves the range instead, which bounds the worst case. Null when the read limit
 * runs out or the target is newer than `hi`.
 */
export async function findLaunchRange(
  timestampOf: (block: bigint) => Promise<bigint>,
  target: bigint,
  lo: bigint,
  hi: bigint,
  span = LOG_WINDOW,
  maxReads = MAX_BLOCK_READS,
): Promise<{ from: bigint; to: bigint } | null> {
  if (lo > hi) return null;
  if (hi - lo <= span) return { from: lo, to: hi };
  let low = lo;
  let high = hi;
  let [lowTime, highTime] = await Promise.all([timestampOf(low), timestampOf(high)]);
  if (lowTime >= target) return { from: low, to: low };
  if (highTime < target) return null;
  let highMoved = false;
  // Invariant: low is before the target time and high is at or after it.
  for (let reads = 2; high - low > span; reads += 1) {
    if (reads >= maxReads) return null;
    let probe = (low + high) / 2n;
    if (reads < 2 + MAX_ESTIMATES && highTime > lowTime) {
      // Aim a little to one side of the estimate, then to the other, so the two reads close in on it.
      const offset = highMoved ? -span / 3n : span / 3n;
      const guess = low + ((target - lowTime) * (high - low)) / (highTime - lowTime) + offset;
      if (guess > low && guess < high) probe = guess;
    }
    const time = await timestampOf(probe);
    highMoved = time >= target;
    if (highMoved) [high, highTime] = [probe, time];
    else [low, lowTime] = [probe, time];
  }
  return { from: low, to: high };
}

function bps(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 1_000_000n) / total) / 100;
}

const cache = new Map<string, { value: CreatorHoldings; expires: number }>();
const CACHE_MS = 15_000;
const MAX_CACHED = 500;

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

type LaunchBuy = {
  bought: boolean;
  tokens: bigint;
  paid: bigint;
  txHash: Hex;
  early: { wallets: number; tokens: bigint } | null;
};
/** A launch never changes, so a found one is kept. A missing one is looked up again after a minute. */
const launchCache = new Map<string, { value: LaunchBuy | null; expires: number }>();
const LAUNCH_MISS_MS = 60_000;

function remember<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= MAX_CACHED && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/** Reads the launch transaction. Null when its log cannot be found within the read limit. */
async function readLaunchBuy(
  client: PublicClient,
  factory: Address,
  token: Address,
  createdAt: bigint,
  deployBlock: bigint,
  pool: Address | undefined,
  notBuyers: readonly string[],
): Promise<LaunchBuy | null> {
  const latest = await client.getBlockNumber();
  const range = await findLaunchRange(
    async (blockNumber) => (await client.getBlock({ blockNumber })).timestamp,
    createdAt,
    deployBlock,
    latest,
  );
  if (!range) return null;
  const launched = await client.getLogs({
    address: factory,
    event: TOKEN_LAUNCHED,
    args: { token },
    fromBlock: range.from,
    // A few blocks can share the launch second, so look slightly past the first of them.
    toBlock: range.to + 5n < latest ? range.to + 5n : latest,
  });
  const txHash = launched[0]?.transactionHash;
  if (!txHash) return null;
  const launchBlock = launched[0]?.blockNumber;
  const lastEarly = typeof launchBlock === "bigint" ? launchBlock + BigInt(EARLY_BLOCKS - 1) : null;
  const [receipt, early] = await Promise.all([
    client.getTransactionReceipt({ hash: txHash }),
    // One log read, made once per token. Skipped until those blocks exist, so the count can't be cached half done.
    pool && lastEarly !== null && lastEarly <= latest
      ? client
          .getLogs({ address: token, event: TRANSFER, fromBlock: launchBlock, toBlock: lastEarly })
          .then((rows) => earlyBuyersFrom(rows, { txHash, pool, notBuyers }))
          .catch(() => null)
      : null,
  ]);
  const buy: LaunchBuy = { bought: false, tokens: 0n, paid: 0n, txHash, early };
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: INITIAL_BUY_EVENTS, data: log.data, topics: log.topics });
      if (decoded.args.token.toLowerCase() !== token.toLowerCase()) continue;
      buy.bought = true;
      buy.tokens = decoded.args.tokensOut;
      buy.paid = "okbIn" in decoded.args ? decoded.args.okbIn : decoded.args.quoteIn;
    } catch {
      /* not an initial buy event */
    }
  }
  return buy;
}

export async function readCreatorHoldings(
  client: PublicClient,
  token: Address,
  options: { factory?: Address; deployBlock?: bigint } = {},
): Promise<CreatorHoldings> {
  const suites: readonly { factory: Address; deployBlock: bigint }[] = options.factory
    ? [{ factory: options.factory, deployBlock: ALL_SUITES[0].deployBlock }]
    : ALL_SUITES;
  for (const suite of suites) {
    const cached = cache.get(suite.factory.toLowerCase() + ":" + token.toLowerCase());
    if (cached && cached.expires > Date.now()) return cached.value;
  }

  // Unknown tokens revert on a factory, so try the current suite first, then earlier ones.
  let found: { suite: (typeof suites)[number]; info: { creator: Address; createdAt: bigint; pool?: Address } } | null = null;
  let lastError: unknown = new Error("Token not found");
  for (const suite of suites) {
    try {
      const info = (await client.readContract({
        address: suite.factory,
        abi: launchpadAbi,
        functionName: "getTokenInfo",
        args: [token],
      })) as { creator: Address; createdAt: bigint; pool?: Address };
      if (!info.creator || /^0x0{40}$/i.test(info.creator)) continue;
      found = { suite, info };
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!found) throw lastError;
  const { info } = found;
  const factory = found.suite.factory;
  const key = factory.toLowerCase() + ":" + token.toLowerCase();

  const deployBlock = options.deployBlock ?? found.suite.deployBlock;
  const knownLaunch = launchCache.get(key);
  let launch = knownLaunch && knownLaunch.expires > Date.now() ? knownLaunch.value : undefined;
  if (launch === undefined) {
    const contracts = findSuite(factory);
    const notBuyers = [info.creator, factory, ...(contracts ? [contracts.lpLocker, contracts.feeRouter, contracts.taxRouter] : [])];
    launch = await withDeadline(
      readLaunchBuy(client, factory, token, info.createdAt, deployBlock, info.pool, notBuyers),
      6_000,
    ).catch(() => null);
    remember(launchCache, key, { value: launch, expires: launch?.early ? Infinity : Date.now() + LAUNCH_MISS_MS });
  }

  const [currentBalance, totalSupply] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [info.creator] }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "totalSupply" }),
  ]);

  const value: CreatorHoldings = {
    token,
    creator: info.creator,
    boughtAtLaunch: launch ? launch.bought : null,
    launchBuyTokens: (launch?.tokens ?? 0n).toString(),
    launchBuyPaid: (launch?.paid ?? 0n).toString(),
    launchTxHash: launch?.txHash ?? null,
    currentBalance: currentBalance.toString(),
    totalSupply: totalSupply.toString(),
    currentShareBps: bps(currentBalance, totalSupply),
    launchBuyShareBps: bps(launch?.tokens ?? 0n, totalSupply),
    earlyBuyers: launch?.early
      ? {
          wallets: launch.early.wallets,
          tokens: launch.early.tokens.toString(),
          shareBps: bps(launch.early.tokens, totalSupply),
          blocks: EARLY_BLOCKS,
        }
      : null,
  };
  remember(cache, key, { value, expires: Date.now() + CACHE_MS });
  return value;
}

const inflight = new Map<string, Promise<CreatorHoldings>>();

/** Same as readCreatorHoldings, but visitors who open the page together share one set of chain reads. */
export function getCreatorHoldings(client: PublicClient, token: Address, scope = "mainnet"): Promise<CreatorHoldings> {
  const key = scope + ":" + token.toLowerCase();
  let pending = inflight.get(key);
  if (!pending) {
    pending = readCreatorHoldings(client, token).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return withDeadline(pending, 12_000, "Creator holdings");
}
