import test from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { holderDividendPoolAbi } from "../abi.ts";
import { classifySyncResult, parseSyncReceiptOutcome } from "../dividendSync.ts";

const POOL: Address = "0x7204c783667C87c01A71329d7988A04417225617";
const NATIVE: Address = "0x0000000000000000000000000000000000000000";

function makeRewardsSyncedLog(newlyArrived: bigint, streamedNow: bigint, undistributed: bigint) {
  const topics = encodeEventTopics({
    abi: holderDividendPoolAbi,
    eventName: "RewardsSynced",
    args: { rewardAsset: NATIVE },
  }) as Hex[];
  const data = encodeAbiParameters(
    [
      { name: "newlyArrived", type: "uint256" },
      { name: "streamedNow", type: "uint256" },
      { name: "undistributed", type: "uint256" },
    ],
    [newlyArrived, streamedNow, undistributed],
  );
  return { address: POOL, topics, data };
}

function makeRewardStreamUpdatedLog(streamTotal: bigint, rewardRate: bigint, streamStart: bigint, periodFinish: bigint) {
  const topics = encodeEventTopics({
    abi: holderDividendPoolAbi,
    eventName: "RewardStreamUpdated",
    args: { rewardAsset: NATIVE },
  }) as Hex[];
  const data = encodeAbiParameters(
    [
      { name: "streamTotal", type: "uint256" },
      { name: "rewardRate", type: "uint256" },
      { name: "streamStart", type: "uint64" },
      { name: "periodFinish", type: "uint64" },
    ],
    [streamTotal, rewardRate, streamStart, periodFinish],
  );
  return { address: POOL, topics, data };
}

test("syncRewards round close is detected from receipt events even when currentRoundInfo is stale or null", () => {
  const amount = 155_894_000_000_000_000n;
  const logs = [
    makeRewardStreamUpdatedLog(amount, amount / 300n, 1_767_000_300n, 1_767_000_600n),
    makeRewardsSyncedLog(amount, amount, 0n),
  ];

  const receiptOutcome = parseSyncReceiptOutcome(POOL, logs);
  assert.equal(receiptOutcome.found, true);
  assert.equal(receiptOutcome.roundClosed, true);
  assert.equal(receiptOutcome.distributed, amount);
  assert.equal(receiptOutcome.waitingRewards, 0n);

  // Stale RPC view returning pre-close roundId = 1 and waitingRewards = 0n (the exact UI-check bug)
  const staleAfter = [1n, 1_767_000_000n, 1_767_000_300n, 1_000n, 0n, 0n, 0n] as const;
  const resStale = classifySyncResult({
    receiptOutcome,
    beforeRoundId: 1n,
    after: staleAfter,
    minRoundReward: 8_000_000_000_000_000n,
    fallbackEarliestClose: 1_767_000_300n,
    nowSec: 1_767_000_350n,
  });
  assert.equal(resStale.roundClosed, true);
  assert.equal(resStale.message, "The waiting fees were shared out. Holders can claim them now.");

  // Even when currentRoundInfo completely fails (null)
  const resNull = classifySyncResult({
    receiptOutcome,
    beforeRoundId: null,
    after: null,
    minRoundReward: 8_000_000_000_000_000n,
    fallbackEarliestClose: null,
    nowSec: 1_767_000_350n,
  });
  assert.equal(resNull.roundClosed, true);
  assert.equal(resNull.message, "The waiting fees were shared out. Holders can claim them now.");
});

test("syncRewards reports below-minimum threshold when RewardsSynced streamedNow is 0 and undistributed < minRoundReward", () => {
  const waiting = 2_000_000_000_000_000n;
  const logs = [makeRewardsSyncedLog(waiting, 0n, waiting)];
  const receiptOutcome = parseSyncReceiptOutcome(POOL, logs);
  assert.equal(receiptOutcome.found, true);
  assert.equal(receiptOutcome.roundClosed, false);
  assert.equal(receiptOutcome.waitingRewards, waiting);

  const res = classifySyncResult({
    receiptOutcome,
    beforeRoundId: 1n,
    after: [1n, 1_767_000_000n, 1_767_000_300n, 1_000n, waiting, 0n, 0n] as const,
    minRoundReward: 8_000_000_000_000_000n,
    fallbackEarliestClose: 1_767_000_300n,
    nowSec: 1_767_000_400n,
  });
  assert.equal(res.roundClosed, false);
  assert.match(res.message, /not enough for a payout yet/);
});
