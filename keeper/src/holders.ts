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
import { mapLimit } from "./enumerate.js";
import { isRangeLimitError, RpcError, type RpcClient, type RpcLog } from "./rpc.js";

export const ZERO = "0x0000000000000000000000000000000000000000";
export const DEAD = "0x000000000000000000000000000000000000dead";
export const ONE = "0x0000000000000000000000000000000000000001";

export interface HolderScanState {
  /** Last block scanned (inclusive). */
  lastBlock: string | null;
  lastBlockHash: string | null;
  /** Cached contract deployment block so cold starts never scan before creation. */
  deploymentBlock?: string | null;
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
    if (last > p.toBlock) return { state, complete: false };
    const hash = await p.rpc.getBlockHash(last);
    if (!hash) return { state, complete: false };
    if (!state.lastBlockHash || hash.toLowerCase() !== state.lastBlockHash.toLowerCase()) {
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
    const endHash = await p.rpc.getBlockHash(scanTo);
    if (!endHash) return { state, complete: false };
    for (const log of logs.filter((l) => !l.removed)) {
      if (log.topics[0]?.toLowerCase() !== PAYOUT_FAILED_TOPIC.toLowerCase() || log.topics.length < 2) continue;
      const user = topicAddress(log.topics[1]!);
      if (user !== ZERO) state.users[user] = 1;
    }
    state.lastBlock = scanTo.toString();
    state.lastBlockHash = endHash;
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
    if (last > p.toBlock) return { state, rescanned: false, logsApplied: 0, complete: false };
    const hash = await p.rpc.getBlockHash(last);
    if (!hash) return { state, rescanned: false, logsApplied: 0, complete: false };
    if (!state.lastBlockHash || hash.toLowerCase() !== state.lastBlockHash.toLowerCase()) {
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
    const endHash = await p.rpc.getBlockHash(scanTo);
    if (!endHash) return { state, rescanned, logsApplied: 0, complete: false };
    logsApplied = logs.length;
    state.seen ??= {};
    applyTransfers(state.balances, logs, state.seen);
    state.lastBlock = scanTo.toString();
    state.lastBlockHash = endHash;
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
  // Several at once: one by one, a coin with thousands of holders would use up the whole run.
  const found = await mapLimit(list, 8, async (h) => ({ address: h.address, replayed: h.balance, onchain: await readContract<bigint>(rpc, token, erc20Abi, "balanceOf", [h.address], block) }));
  const mismatches = found.filter((h) => h.onchain !== h.replayed);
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

export interface MultiScanTarget<TState extends { lastBlock: string | null; lastBlockHash: string | null; deploymentBlock?: string | null }> {
  address: Address;
  state: TState;
  resetState: () => TState;
  applyLogs: (state: TState, logs: RpcLog[]) => void;
}

export interface MultiScanResult {
  /** Map of lowercase address -> whether scan reached toBlock. */
  complete: Map<string, boolean>;
  /** Map of lowercase address -> whether a reorg triggered a rescan. */
  rescanned: Map<string, boolean>;
  /** True if stopped early due to deadlineMs, maxBlocksPerRun or a node that is behind. */
  stoppedEarly: boolean;
  chunksProcessed: number;
}

/**
 * Scan multiple contract addresses together in ONE multi-address eth_getLogs call per chunk.
 * Supports:
 *  - per-target reorg detection & deploymentBlock caching
 *  - nodes that are behind: a block they don't have yet is neither a reorg nor a block without transfers
 *  - automatic chunk halving on HTTP 400 / -32602 / range-limit errors
 *  - soft wall-clock time budget (deadlineMs) & maxBlocksPerRun cap
 *  - incremental checkpoint callbacks during long cold starts
 */
export async function scanMultiAddressLogs<
  TState extends { lastBlock: string | null; lastBlockHash: string | null; deploymentBlock?: string | null },
>(params: {
  rpc: RpcClient;
  targets: MultiScanTarget<TState>[];
  topic0: string;
  startBlock: bigint;
  toBlock: bigint;
  chunkSize: bigint;
  maxBlocksPerRun?: bigint;
  deadlineMs?: number;
  checkpointEveryChunks?: number;
  onCheckpoint?: () => void;
}): Promise<MultiScanResult> {
  const { rpc, targets, topic0, startBlock, toBlock, maxBlocksPerRun, deadlineMs, onCheckpoint } = params;
  const checkpointEvery = params.checkpointEveryChunks ?? 20;
  const complete = new Map<string, boolean>();
  const rescanned = new Map<string, boolean>();
  if (targets.length === 0) return { complete, rescanned, stoppedEarly: false, chunksProcessed: 0 };

  // 1. Validate checkpoints & resolve starting block per target.
  const nextFrom = new Map<string, bigint>();
  const targetByAddr = new Map<string, MultiScanTarget<TState>>();
  let behind = false;
  for (const t of targets) {
    const key = t.address.toLowerCase();
    targetByAddr.set(key, t);
    rescanned.set(key, false);
    if (t.state.lastBlock !== null) {
      const last = BigInt(t.state.lastBlock);
      const hash = last > toBlock ? null : await rpc.getBlockHash(last);
      if (!hash) {
        // The node is behind the last run. The history stays and the scan goes on when a node has the block.
        complete.set(key, false);
        behind = true;
        continue;
      }
      if (!t.state.lastBlockHash || hash.toLowerCase() !== t.state.lastBlockHash.toLowerCase()) {
        const cachedDep = t.state.deploymentBlock ?? null;
        t.state = t.resetState();
        t.state.deploymentBlock = cachedDep;
        rescanned.set(key, true);
      }
    }
    let from: bigint;
    if (t.state.lastBlock !== null) {
      from = BigInt(t.state.lastBlock) + 1n;
    } else if (t.state.deploymentBlock) {
      from = BigInt(t.state.deploymentBlock);
    } else {
      const dep = await findDeploymentBlock(rpc, t.address, startBlock, toBlock);
      t.state.deploymentBlock = dep.toString();
      from = dep;
    }
    if (from > toBlock) {
      complete.set(key, true);
    } else {
      complete.set(key, false);
      nextFrom.set(key, from);
    }
  }

  let chunk = params.chunkSize < 1n ? 1n : params.chunkSize;
  let blocksScanned = 0n;
  let chunksProcessed = 0;
  let stoppedEarly = behind;

  while (nextFrom.size > 0) {
    if (deadlineMs !== undefined && Date.now() >= deadlineMs) {
      stoppedEarly = true;
      break;
    }
    if (maxBlocksPerRun && maxBlocksPerRun > 0n && blocksScanned >= maxBlocksPerRun) {
      stoppedEarly = true;
      break;
    }

    // Find the earliest starting block among all remaining targets.
    let minFrom = toBlock + 1n;
    for (const f of nextFrom.values()) {
      if (f < minFrom) minFrom = f;
    }
    if (minFrom > toBlock) break;

    // Align chunk end so we don't cross a later target's start block unnecessarily (keeps per-target ranges exact).
    let chunkEnd = minFrom + chunk - 1n;
    if (chunkEnd > toBlock) chunkEnd = toBlock;
    if (maxBlocksPerRun && maxBlocksPerRun > 0n) {
      const remaining = maxBlocksPerRun - blocksScanned;
      if (chunkEnd - minFrom + 1n > remaining) chunkEnd = minFrom + remaining - 1n;
    }
    for (const f of nextFrom.values()) {
      if (f > minFrom && f - 1n < chunkEnd) chunkEnd = f - 1n;
    }

    // Active targets whose nextFrom === minFrom
    const activeKeys: string[] = [];
    const activeAddresses: Address[] = [];
    for (const [k, f] of nextFrom.entries()) {
      if (f === minFrom) {
        activeKeys.push(k);
        activeAddresses.push(targetByAddr.get(k)!.address);
      }
    }

    const fetchAddresses = async (addrs: Address[]): Promise<RpcLog[]> => {
      try {
        return await rpc.getLogs({
          fromBlock: minFrom,
          toBlock: chunkEnd,
          address: addrs.length === 1 ? addrs[0]! : addrs,
          topics: [topic0],
        });
      } catch (error) {
        const isAddrLimit =
          error instanceof RpcError &&
          addrs.length > 1 &&
          (/address|filter|topic|too many|limit|invalid params/i.test(error.message) ||
            error.code === -32602 ||
            error.code === -32005);
        // If block range can still be halved for a block-range error, let outer loop halve blocks first.
        if (error instanceof RpcError && isRangeLimitError(error) && !/address/i.test(error.message) && chunkEnd > minFrom) {
          throw error;
        }
        if (isAddrLimit) {
          const mid = Math.ceil(addrs.length / 2);
          const left = await fetchAddresses(addrs.slice(0, mid));
          const right = await fetchAddresses(addrs.slice(mid));
          return [...left, ...right];
        }
        throw error;
      }
    };

    let logs: RpcLog[];
    try {
      logs = await fetchAddresses(activeAddresses);
    } catch (error) {
      if (error instanceof RpcError && isRangeLimitError(error) && chunkEnd > minFrom) {
        chunk = (chunkEnd - minFrom + 1n) / 2n || 1n;
        continue;
      }
      throw error;
    }

    const byAddr = new Map<string, RpcLog[]>();
    for (const log of logs) {
      const a = log.address.toLowerCase();
      let list = byAddr.get(a);
      if (!list) {
        list = [];
        byAddr.set(a, list);
      }
      list.push(log);
    }

    const endHash = await rpc.getBlockHash(chunkEnd);
    if (!endHash) {
      // This node has not seen the block, so it could not know the transfers in it either.
      stoppedEarly = true;
      break;
    }
    for (const k of activeKeys) {
      const t = targetByAddr.get(k)!;
      t.applyLogs(t.state, byAddr.get(k) ?? []);
      t.state.lastBlock = chunkEnd.toString();
      t.state.lastBlockHash = endHash;
      if (chunkEnd >= toBlock) {
        complete.set(k, true);
        nextFrom.delete(k);
      } else {
        nextFrom.set(k, chunkEnd + 1n);
      }
    }

    blocksScanned += chunkEnd - minFrom + 1n;
    chunksProcessed++;
    if (onCheckpoint && chunksProcessed % checkpointEvery === 0) {
      onCheckpoint();
    }
  }

  if (onCheckpoint && chunksProcessed > 0) onCheckpoint();
  return { complete, rescanned, stoppedEarly, chunksProcessed };
}
