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
import { getAddress, type Address } from "viem";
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

export interface ScanHoldersParams {
  rpc: RpcClient;
  token: Address;
  startBlock: bigint;
  /** Snapshot block (inclusive), normally head - confirmations. */
  toBlock: bigint;
  chunkSize: bigint;
  state: HolderScanState;
}

export interface ScanHoldersResult {
  state: HolderScanState;
  rescanned: boolean;
  logsApplied: number;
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
  const from = state.lastBlock === null ? p.startBlock : BigInt(state.lastBlock) + 1n;
  let logsApplied = 0;
  if (from <= p.toBlock) {
    const logs = await fetchTransferLogs(p.rpc, p.token, from, p.toBlock, p.chunkSize);
    logsApplied = logs.length;
    state.seen ??= {};
    applyTransfers(state.balances, logs, state.seen);
    state.lastBlock = p.toBlock.toString();
    state.lastBlockHash = await p.rpc.getBlockHash(p.toBlock);
  }
  if (!state.seen || Object.keys(state.seen).length === 0) {
    // Older state files without "seen": seed from current balances.
    state.seen = { ...(state.seen ?? {}) };
    for (const a of Object.keys(state.balances)) state.seen[a] = 1;
  }
  return { state, rescanned, logsApplied };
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
