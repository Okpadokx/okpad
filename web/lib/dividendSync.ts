import { type Address, type Hex, decodeEventLog } from "viem";

export const SYNC_RECEIPT_EVENTS_ABI = [
  {
    type: "event",
    name: "RewardsSynced",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "newlyArrived", type: "uint256", indexed: false },
      { name: "streamedNow", type: "uint256", indexed: false },
      { name: "undistributed", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RewardStreamUpdated",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "streamTotal", type: "uint256", indexed: false },
      { name: "rewardRate", type: "uint256", indexed: false },
      { name: "streamStart", type: "uint64", indexed: false },
      { name: "periodFinish", type: "uint64", indexed: false },
    ],
  },
] as const;

export type SyncReceiptOutcome = {
  found: boolean;
  roundClosed: boolean;
  distributed: bigint;
  waitingRewards: bigint | null;
};

/**
 * Inspects confirmed syncRewards() receipt logs emitted by `pool` to detect whether a
 * dividend round closed without relying on a potentially stale post-tx RPC view call.
 */
export function parseSyncReceiptOutcome(
  pool: Address,
  logs: readonly { address: string; data: Hex; topics: readonly Hex[] }[],
): SyncReceiptOutcome {
  const target = pool.toLowerCase();
  let found = false;
  let roundClosed = false;
  let distributed = 0n;
  let waitingRewards: bigint | null = null;

  for (const log of logs) {
    if (log.address.toLowerCase() !== target) continue;
    if (log.topics.length === 0) continue;
    try {
      const decoded = decodeEventLog({
        abi: SYNC_RECEIPT_EVENTS_ABI,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
        strict: false,
      });
      if (decoded.eventName === "RewardStreamUpdated") {
        found = true;
        const args = decoded.args as { streamTotal?: bigint } | undefined;
        const streamTotal = args?.streamTotal ?? 0n;
        if (streamTotal > 0n) {
          roundClosed = true;
          distributed = streamTotal;
        }
      } else if (decoded.eventName === "RewardsSynced") {
        found = true;
        const args = decoded.args as { streamedNow?: bigint; undistributed?: bigint } | undefined;
        const streamedNow = args?.streamedNow ?? 0n;
        if (streamedNow > 0n) {
          roundClosed = true;
          distributed = streamedNow;
        }
        if (typeof args?.undistributed === "bigint") {
          waitingRewards = args.undistributed;
        }
      }
    } catch {
      /* ignore unrelated events emitted by the pool */
    }
  }

  return { found, roundClosed, distributed, waitingRewards };
}

function formatWaitRemaining(earliestClose: bigint, nowSec: bigint): string {
  const diff = earliestClose > nowSec ? Number(earliestClose - nowSec) : 0;
  if (diff <= 0) return "now";
  if (diff < 60) return `in ${diff}s`;
  const mins = Math.ceil(diff / 60);
  return `in ~${mins} min`;
}

export function classifySyncResult(params: {
  receiptOutcome: SyncReceiptOutcome;
  beforeRoundId: bigint | null;
  after: readonly [bigint, number | bigint, number | bigint, bigint, bigint, bigint, number | bigint] | null;
  minRoundReward: bigint;
  fallbackEarliestClose: bigint | null;
  nowSec: bigint;
}): {
  roundClosed: boolean;
  tooEarly: boolean;
  earliestClose: bigint | null;
  message: string;
} {
  const { receiptOutcome, beforeRoundId, after, minRoundReward, fallbackEarliestClose, nowSec } = params;
  const roundClosed = receiptOutcome.found
    ? receiptOutcome.roundClosed
    : Boolean(beforeRoundId !== null && after && after[0] > beforeRoundId);
  const nextEarliest = after ? BigInt(after[2]) : fallbackEarliestClose;
  const waitingAfter = receiptOutcome.waitingRewards !== null ? receiptOutcome.waitingRewards : after ? after[4] : 0n;
  const tooEarly = !roundClosed && Boolean(nextEarliest && nowSec < nextEarliest);
  const belowMinReward = !roundClosed && minRoundReward > 0n && waitingAfter < minRoundReward;

  return {
    roundClosed,
    tooEarly,
    earliestClose: nextEarliest,
    message: roundClosed
      ? "Fees collected and dividend round closed."
      : tooEarly && nextEarliest
        ? `Fees synced into the dividend pool. The current round can close ${formatWaitRemaining(nextEarliest, nowSec)}.`
        : belowMinReward
          ? "Fees synced into the dividend pool. Waiting rewards have not reached the minimum round payout threshold yet."
          : "Fees synced into the dividend pool.",
  };
}
