/**
 * Holder discovery from ERC-20 Transfer logs.
 *
 * Balances are rebuilt by replaying Transfer(from, to, value) in chain order.
 * The scan is incremental: state keeps per-token balances and the last scanned
 * block (plus its hash). On the next run the stored hash is compared with the
 * chain; on a mismatch (reorg) the token is rescanned from its start block.
 *
 * Excluded from payouts: the zero address, the burn address, the token itself,
 * its Uniswap V3 pool, the LP locker, the fee router, the launch factory, the
 * dividend distributor, and any operator-configured exclusions.
 */
import { getAddress, toEventSelector, type Address } from "viem";
import { erc20Abi, TRANSFER_TOPIC } from "./abis.js";
import { readContract } from "./chain.js";
import { isRangeLimitError, RpcError, type RpcClient, type RpcLog } from "./rpc.js";

export const ZERO = "0x0000000000000000000000000000000000000000";
export const DEAD = "0x000000000000000000000000000000000000dead";
export const ONE = "0x0000000000000000000000000000000000000001";

export interface HolderScanState {
  /** Last block scanned (inclusive). */
  lastBlock: string | null;
  lastBlockHash: string | null;
  /** address (lowercase) -> balance decimal string (only positive balances) */
  balances: Record<string, string>;
  /**
   * Every non-zero address that ever received or sent the token (lowercase -> 1).
   * Sellers who sold everything can still have accrued, unpaid rewards, so the
   * payout candidate set is this set, not only current holders.
   */
  seen?: Record<string, 1>;
}

export interface Holder {
  address: Address;
  balance: bigint;
}

export function emptyScanState(): HolderScanState {
  return { lastBlock: null, lastBlockHash: null, balances: {}, seen: {} };
}

function topicAddress(topic: string): string {
  return ("0x" + topic.slice(26)).toLowerCase();
}

export function compareLogs(a: RpcLog, b: RpcLog): number {
  const d = BigInt(a.blockNumber) - BigInt(b.blockNumber);
  if (d !== 0n) return d < 0n ? -1 : 1;
  const t = Number(BigInt(a.transactionIndex)) - Number(BigInt(b.transactionIndex));
  if (t !== 0) return t;
  return Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex));
}

/** Apply Transfer logs to a balance map (mutates and returns it). */
export function applyTransfers(
  balances: Record<string, string>,
  logs: RpcLog[],
  state_seen?: Record<string, 1>,
): Record<string, string> {
  for (const log of [...logs].filter((l) => !l.removed).sort(compareLogs)) {
    if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC || log.topics.length < 3) continue;
    const from = topicAddress(log.topics[1]!);
    const to = topicAddress(log.topics[2]!);
    const value = BigInt(log.data === "0x" ? "0x0" : log.data);
    if (from !== ZERO && state_seen) state_seen[from] = 1;
    if (to !== ZERO && state_seen) state_seen[to] = 1;
    if (from !== ZERO) {
      const next = BigInt(balances[from] ?? "0") - value;
      if (next <= 0n) delete balances[from];
      else balances[from] = next.toString();
    }
    if (to !== ZERO) {
      balances[to] = (BigInt(balances[to] ?? "0") + value).toString();
    }
  }
  return balances;
}

/** Fetch Transfer logs for one token over [fromBlock, toBlock], halving the range on limit errors. */
export async function fetchTransferLogs(
  rpc: RpcClient,
  token: Address,
  fromBlock: bigint,
  toBlock: bigint,
  chunkSize: bigint,
): Promise<RpcLog[]> {
  const out: RpcLog[] = [];
  let chunk = chunkSize < 1n ? 1n : chunkSize;
  let from = fromBlock;
  while (from <= toBlock) {
    const to = from + chunk - 1n > toBlock ? toBlock : from + chunk - 1n;
    try {
      const logs = await rpc.getLogs({ fromBlock: from, toBlock: to, address: token, topics: [TRANSFER_TOPIC] });
      out.push(...logs);
      from = to + 1n;
    } catch (error) {
      if (error instanceof RpcError && isRangeLimitError(error) && to > from) {
        chunk = (to - from + 1n) / 2n || 1n;
        continue;
      }
      throw error;
    }
  }
  return out;
}

export const PAYOUT_FAILED_TOPIC = toEventSelector("event PayoutFailed(address indexed user, address indexed rewardAsset, uint256 amount)");

/**
 * Find the earliest block in [minBlock, maxBlock] where contract `target` has code.
 * Uses binary search over eth_getCode (<= ~22 RPC calls even over millions of blocks).
 * Falls back cleanly to `minBlock` if the RPC does not serve historical state.
 */
export async function findDeploymentBlock(
  rpc: RpcClient,
  target: Address,
  minBlock: bigint,
  maxBlock: bigint,
): Promise<bigint> {
  if (minBlock >= maxBlock) return minBlock;
  if (typeof rpc.getCode !== "function") return minBlock;
  const hasCode = (code: string | null | undefined) => Boolean(code && code !== "0x" && code !== "0x0");
  try {
    if (hasCode(await rpc.getCode(target, minBlock))) return minBlock;
    if (!hasCode(await rpc.getCode(target, maxBlock))) return minBlock;
    let lo = minBlock + 1n;
    let hi = maxBlock;
    while (lo < hi) {
      const mid = lo + (hi - lo) / 2n;
      if (hasCode(await rpc.getCode(target, mid))) hi = mid;
      else lo = mid + 1n;
    }
    return lo;
  } catch {
    return minBlock;
  }
}

/** Fetch logs for one contract + topic0 over [fromBlock, toBlock], halving on range limit errors. */
export async function fetchTopicLogs(
  rpc: RpcClient,
  address: Address,
  topic0: string,
  fromBlock: bigint,
  toBlock: bigint,
  chunkSize: bigint,
): Promise<RpcLog[]> {
  const out: RpcLog[] = [];
  let chunk = chunkSize < 1n ? 1n : chunkSize;
  let from = fromBlock;
  while (from <= toBlock) {
    const to = from + chunk - 1n > toBlock ? toBlock : from + chunk - 1n;
    try {
      const logs = await rpc.getLogs({ fromBlock: from, toBlock: to, address, topics: [topic0] });
      out.push(...logs);
      from = to + 1n;
    } catch (error) {
      if (error instanceof RpcError && isRangeLimitError(error) && to > from) {
        chunk = (to - from + 1n) / 2n || 1n;
        continue;
      }
      throw error;
    }
  }
  return out;
}

export interface FailedPayoutScanParams {
  rpc: RpcClient;
  pool: Address;
  startBlock: bigint;
  toBlock: bigint;
  chunkSize: bigint;
  maxBlocksPerRun?: bigint;
  state: { lastBlock: string | null; lastBlockHash: string | null; users: Record<string, 1> };
}

/** Incrementally scan PayoutFailed(indexed user, ...) logs on a dividend pool. */
export async function scanFailedPayoutUsers(p: FailedPayoutScanParams): Promise<{
  state: { lastBlock: string | null; lastBlockHash: string | null; users: Record<string, 1> };
  complete: boolean;
}> {
  let state = p.state;
  if (state.lastBlock !== null) {
    const last = BigInt(state.lastBlock);
    const hash = await p.rpc.getBlockHash(last);
    if (last > p.toBlock || !hash || !state.lastBlockHash || hash.toLowerCase() !== state.lastBlockHash.toLowerCase()) {
      state = { lastBlock: null, lastBlockHash: null, users: {} };
    }
  }
  const from =
    state.lastBlock === null
      ? await findDeploymentBlock(p.rpc, p.pool, p.startBlock, p.toBlock)
      : BigInt(state.lastBlock) + 1n;
  let scanTo = p.toBlock;
  if (from <= p.toBlock) {
    if (p.maxBlocksPerRun && p.maxBlocksPerRun > 0n && p.toBlock - from + 1n > p.maxBlocksPerRun) {
      scanTo = from + p.maxBlocksPerRun - 1n;
    }
    const logs = await fetchTopicLogs(p.rpc, p.pool, PAYOUT_FAILED_TOPIC, from, scanTo, p.chunkSize);
    for (const log of logs.filter((l) => !l.removed)) {
      if (log.topics[0]?.toLowerCase() !== PAYOUT_FAILED_TOPIC.toLowerCase() || log.topics.length < 2) continue;
      const user = topicAddress(log.topics[1]!);
      if (user !== ZERO) state.users[user] = 1;
    }
    state.lastBlock = scanTo.toString();
    state.lastBlockHash = await p.rpc.getBlockHash(scanTo);
  }
  return { state, complete: scanTo >= p.toBlock };
}

export interface ScanHoldersParams {
  rpc: RpcClient;
  token: Address;
  startBlock: bigint;
  /** Snapshot block (inclusive), normally head - confirmations. */
  toBlock: bigint;
  chunkSize: bigint;
  /** Optional cap on blocks scanned in one run (keeps cold starts bounded). */
  maxBlocksPerRun?: bigint;
  state: HolderScanState;
}

export interface ScanHoldersResult {
  state: HolderScanState;
  rescanned: boolean;
  logsApplied: number;
  /** True when the scan reached toBlock; false if capped by maxBlocksPerRun. */
  complete: boolean;
}

export async function scanHolders(p: ScanHoldersParams): Promise<ScanHoldersResult> {
  let state = p.state;
  let rescanned = false;
  if (state.lastBlock !== null) {
    const last = BigInt(state.lastBlock);
    const hash = await p.rpc.getBlockHash(last);
    if (last > p.toBlock || !hash || !state.lastBlockHash || hash.toLowerCase() !== state.lastBlockHash.toLowerCase()) {
      state = emptyScanState();
      rescanned = true;
    }
  }
  const from =
    state.lastBlock === null
      ? await findDeploymentBlock(p.rpc, p.token, p.startBlock, p.toBlock)
      : BigInt(state.lastBlock) + 1n;
  let logsApplied = 0;
  let scanTo = p.toBlock;
  if (from <= p.toBlock) {
    if (p.maxBlocksPerRun && p.maxBlocksPerRun > 0n && p.toBlock - from + 1n > p.maxBlocksPerRun) {
      scanTo = from + p.maxBlocksPerRun - 1n;
    }
    const logs = await fetchTransferLogs(p.rpc, p.token, from, scanTo, p.chunkSize);
    logsApplied = logs.length;
    state.seen ??= {};
    applyTransfers(state.balances, logs, state.seen);
    state.lastBlock = scanTo.toString();
    state.lastBlockHash = await p.rpc.getBlockHash(scanTo);
  }
  if (!state.seen || Object.keys(state.seen).length === 0) {
    // Older state files without "seen": seed from current balances.
    state.seen = { ...(state.seen ?? {}) };
    for (const a of Object.keys(state.balances)) state.seen[a] = 1;
  }
  return { state, rescanned, logsApplied, complete: scanTo >= p.toBlock };
}

export function excludedSet(addresses: (string | undefined | null)[]): Set<string> {
  const set = new Set<string>([ZERO, DEAD, ONE]);
  for (const a of addresses) if (a) set.add(a.toLowerCase());
  return set;
}

/** Holders with a positive balance, excluding protocol addresses, sorted by address. */
export function holdersFromBalances(balances: Record<string, string>, excluded: Set<string>): Holder[] {
  return Object.entries(balances)
    .filter(([a, b]) => BigInt(b) > 0n && !excluded.has(a.toLowerCase()))
    .map(([a, b]) => ({ address: getAddress(a), balance: BigInt(b) }))
    .sort((x, y) => (x.address.toLowerCase() < y.address.toLowerCase() ? -1 : 1));
}

export interface VerifyResult {
  checked: number;
  mismatches: { address: Address; replayed: bigint; onchain: bigint }[];
}

/** Cross-check replayed balances against balanceOf at the snapshot block. */
export async function verifyBalances(
  rpc: RpcClient,
  token: Address,
  holders: Holder[],
  block: bigint,
  extraAddresses: Address[] = [],
  balances: Record<string, string> = {},
): Promise<VerifyResult> {
  const list: Holder[] = [...holders, ...extraAddresses.map((a) => ({ address: a, balance: BigInt(balances[a.toLowerCase()] ?? "0") }))];
  const mismatches: VerifyResult["mismatches"] = [];
  for (const h of list) {
    const onchain = await readContract<bigint>(rpc, token, erc20Abi, "balanceOf", [h.address], block);
    if (onchain !== h.balance) mismatches.push({ address: h.address, replayed: h.balance, onchain });
  }
  return { checked: list.length, mismatches };
}

/** Candidate payout addresses: everyone who ever held the token, minus excluded addresses. */
export function candidatesFromSeen(state: HolderScanState, excluded: Set<string>): Address[] {
  const seen = state.seen ?? {};
  const all = new Set<string>([...Object.keys(seen), ...Object.keys(state.balances)]);
  return [...all]
    .filter((a) => !excluded.has(a.toLowerCase()))
    .map((a) => getAddress(a))
    .sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : 1));
}
