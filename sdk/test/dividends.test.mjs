import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, toFunctionSelector } from "viem";
import {
  DIVIDEND_ACC_PRECISION,
  DIVIDEND_NATIVE_ASSET,
  DIVIDEND_STREAM_DURATION,
  DIVIDEND_PUSH_GAS_LIMIT,
  DIVIDEND_MIN_COLLECT_GAS,
  DIVIDEND_SYNC_REWARDS_MIN_GAS,
  computeSyncRewardsGas,
  XLAYER_MAINNET_ADDRESSES,
  ZERO_ADDRESS,
  batchClaimDividends,
  claimDividends,
  computeProRataDividend,
  encodeBatchClaimForDividends,
  encodeClaimDividends,
  encodeClaimDividendsCalldata,
  encodeClaimForDividends,
  encodeSyncDividendRewards,
  encodeSyncRewardsCalldata,
  encodeCollectTokenFeesCall,
  encodeReclaimExpiredDividends,
  encodeBatchReclaimExpiredDividends,
  getDividendRoundInfo,
  getDividendCurrentRoundInfo,
  getDividendRoundWeight,
  getDividendFailedPayout,
  getBatchPendingDividends,
  getDividendPoolForToken,
  getDividendPoolState,
  getDividendStreamInfo,
  getPendingDividends,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  resolveDividendFeeRecipient,
} from "../dist/index.js";

const CREATOR = "0x1111111111111111111111111111111111111111";
const POOL = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x3333333333333333333333333333333333333333";
const USER = "0x4444444444444444444444444444444444444444";
const USDC = XLAYER_MAINNET_ADDRESSES.USDC;

test("binary dividend toggle routes 100% of 70% creator share to the dividend factory or creator", () => {
  const on = resolveDividendFeeRecipient({
    holderDividendsEnabled: true,
    creatorFeeRecipient: CREATOR,
    predictedDividendPool: POOL,
  });
  assert.equal(on.holderDividendsEnabled, true);
  assert.equal(on.feeRecipient, XLAYER_MAINNET_ADDRESSES.HolderDividendFactory);
  const custom = resolveDividendFeeRecipient({
    holderDividendsEnabled: true,
    creatorFeeRecipient: CREATOR,
    predictedDividendPool: POOL,
    dividendFactory: USER,
  });
  assert.equal(custom.feeRecipient, USER);
  assert.equal(on.holderFeeBps, 7000);
  assert.equal(on.creatorWalletFeeBps, 0);

  const off = resolveDividendFeeRecipient({
    holderDividendsEnabled: false,
    creatorFeeRecipient: CREATOR,
    predictedDividendPool: POOL,
  });
  assert.equal(off.holderDividendsEnabled, false);
  assert.equal(off.feeRecipient, CREATOR);
  assert.equal(off.holderFeeBps, 0);
  assert.equal(off.creatorWalletFeeBps, 7000);
});

test("pro-rata dividend math matches on-chain 1e36 precision by holder balance", () => {
  assert.equal(DIVIDEND_ACC_PRECISION, 10n ** 36n);
  assert.equal(DIVIDEND_NATIVE_ASSET, ZERO_ADDRESS);
  assert.equal(DIVIDEND_STREAM_DURATION, 300n);
  assert.equal(DIVIDEND_PUSH_GAS_LIMIT, 100_000n);
  assert.equal(DIVIDEND_MIN_COLLECT_GAS, 1_500_000n);
  assert.equal(DIVIDEND_SYNC_REWARDS_MIN_GAS, 2_000_000n);
  assert.equal(computeSyncRewardsGas(null), 2_000_000n);
  assert.equal(computeSyncRewardsGas(1_000_000n), 2_000_000n);
  assert.equal(computeSyncRewardsGas(2_000_000n), 2_600_000n);

  const reward = 7_000_000_000_000_000_000n; // 7 OKB
  const total = 1_000_000n * 10n ** 18n;
  const alice = computeProRataDividend({ rewardAmount: reward, holderBalance: 500_000n * 10n ** 18n, totalEligibleSupply: total });
  const bob = computeProRataDividend({ rewardAmount: reward, holderBalance: 300_000n * 10n ** 18n, totalEligibleSupply: total });
  const carol = computeProRataDividend({ rewardAmount: reward, holderBalance: 200_000n * 10n ** 18n, totalEligibleSupply: total });

  assert.equal(alice, 3_500_000_000_000_000_000n);
  assert.equal(bob, 2_100_000_000_000_000_000n);
  assert.equal(carol, 1_400_000_000_000_000_000n);
  assert.equal(alice + bob + carol, reward);

  assert.equal(computeProRataDividend({ rewardAmount: reward, holderBalance: 0n, totalEligibleSupply: total }), 0n);
  assert.equal(computeProRataDividend({ rewardAmount: reward, holderBalance: 1n, totalEligibleSupply: 0n }), 0n);
});

test("automatic dividend ABIs expose the no-staking interface and no staking functions", () => {
  const factoryFns = new Set(holderDividendFactoryAbi.filter((x) => x.type === "function").map((x) => x.name));
  for (const f of ["predictPool", "poolOf", "poolCount", "poolAt", "deployPoolForLaunch"]) assert.ok(factoryFns.has(f), f);
  for (const f of ["deployPool", "ensurePool"]) assert.equal(factoryFns.has(f), false, f);

  const poolFns = new Set(holderDividendPoolAbi.filter((x) => x.type === "function").map((x) => x.name));
  for (const f of [
    "launchToken",
    "rewardAsset",
    "totalEligibleSupply",
    "eligibleBalance",
    "isExcluded",
    "pendingRewards",
    "batchPendingRewards",
    "streamInfo",
    "syncRewards",
    "claim",
    "claimFor",
    "batchClaimFor",
  ]) {
    assert.ok(poolFns.has(f), f);
  }
  for (const f of ["stake", "unstake", "stakedBalance", "totalStaked", "lastStakeBlock", "claimAll", "claimToken", "rewardAssets"]) {
    assert.equal(poolFns.has(f), false, f);
  }
});

test("claim, claimFor, batchClaimFor and syncRewards encoders roundtrip cleanly", () => {
  assert.equal(encodeClaimDividends(), toFunctionSelector("claim()"));
  assert.equal(claimDividends(), encodeClaimDividends());
  assert.equal(encodeClaimDividendsCalldata(), encodeClaimDividends());
  assert.equal(encodeClaimDividendsCalldata(USDC), encodeClaimDividends());
  assert.equal(encodeClaimDividendsCalldata(ZERO_ADDRESS), encodeClaimDividends());
  assert.throws(() => encodeClaimDividendsCalldata("not-an-address"), TypeError);

  const claimFor = decodeFunctionData({ abi: holderDividendPoolAbi, data: encodeClaimForDividends(USER.toLowerCase()) });
  assert.equal(claimFor.functionName, "claimFor");
  assert.equal(claimFor.args[0], USER);
  assert.throws(() => encodeClaimForDividends("0x1234"), TypeError);

  const batch = decodeFunctionData({ abi: holderDividendPoolAbi, data: encodeBatchClaimForDividends([USER, CREATOR]) });
  assert.equal(batch.functionName, "batchClaimFor");
  assert.deepEqual(batch.args[0], [USER, CREATOR]);
  assert.equal(batchClaimDividends([USER]), encodeBatchClaimForDividends([USER]));
  assert.throws(() => encodeBatchClaimForDividends([]), RangeError);

  assert.equal(encodeSyncDividendRewards(), toFunctionSelector("syncRewards()"));
  assert.equal(encodeSyncRewardsCalldata(), encodeSyncDividendRewards());
  assert.equal(encodeSyncRewardsCalldata(USDC), encodeSyncDividendRewards());
  assert.throws(() => encodeSyncRewardsCalldata("0x1234"), TypeError);
});

test("getDividendPoolForToken resolves deployed and predicted pools from HolderDividendFactory", async () => {
  const deployedClient = {
    readContract: async ({ address, functionName, args }) => {
      // Suite detection asks each launch factory first; this token is on the current suite.
      if (functionName === "isLaunchToken") return address === XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;
      assert.equal(address, XLAYER_MAINNET_ADDRESSES.HolderDividendFactory);
      assert.deepEqual(args, [TOKEN]);
      if (functionName === "poolOf") return POOL;
      if (functionName === "predictPool") return POOL;
      throw new Error("unexpected fn: " + functionName);
    },
  };

  const deployed = await getDividendPoolForToken(TOKEN, { client: deployedClient });
  assert.equal(deployed.deployed, true);
  assert.equal(deployed.pool, POOL);
  assert.equal(deployed.deployedPool, POOL);
  assert.equal(deployed.predictedPool, POOL);
  assert.equal(deployed.factory, XLAYER_MAINNET_ADDRESSES.HolderDividendFactory);

  const predictedClient = {
    readContract: async ({ address, functionName }) => {
      if (functionName === "isLaunchToken") return address === XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;
      if (functionName === "poolOf") return ZERO_ADDRESS;
      if (functionName === "predictPool") return POOL;
      throw new Error("unexpected fn: " + functionName);
    },
  };

  const notDeployed = await getDividendPoolForToken(TOKEN, { client: predictedClient });
  assert.equal(notDeployed.deployed, false);
  assert.equal(notDeployed.pool, POOL);
  assert.equal(notDeployed.deployedPool, null);
  assert.equal(notDeployed.predictedPool, POOL);

  await assert.rejects(() => getDividendPoolForToken("0xbad", { client: deployedClient }), TypeError);
});

const NOW = 1_800_000_000n;
const STREAM = [ZERO_ADDRESS, 10n ** 36n, 1_000n, 250n, Number(NOW - 21_600n), Number(NOW + 64_800n), 40n, 5_000n, 1_200n, 1_000_000n * 10n ** 18n];

function mockPoolClient() {
  return {
    getCode: async () => "0x60806040",
    readContract: async ({ functionName, args }) => {
      switch (functionName) {
        case "launchToken":
          return TOKEN;
        case "feeRouter":
          return XLAYER_MAINNET_ADDRESSES.FeeRouter;
        case "rewardAsset":
          return ZERO_ADDRESS;
        case "totalEligibleSupply":
          return 1_000_000n * 10n ** 18n;
        case "streamInfo":
          return STREAM;
        case "eligibleBalance":
          assert.equal(args[0], USER);
          return 250_000n * 10n ** 18n;
        case "isExcluded":
          return false;
        case "pendingRewards":
          assert.equal(args[0], USER);
          return 950n;
        case "batchPendingRewards":
          return args[0].map((_, i) => BigInt(i + 1) * 10n);
        default:
          throw new Error("unexpected fn: " + functionName);
      }
    },
  };
}

test("getDividendPoolState reads automatic pool, holder eligibility, pending and stream state", async () => {
  const empty = await getDividendPoolState(POOL, USER, { client: { getCode: async () => undefined } });
  assert.equal(empty.deployed, false);
  assert.equal(empty.pool, POOL);
  assert.equal(empty.account, USER);
  assert.equal(empty.totalEligibleSupply, 0n);
  assert.equal(empty.eligibleBalance, 0n);
  assert.equal(empty.pendingDividends, 0n);
  assert.equal(empty.stream, null);

  const state = await getDividendPoolState(POOL, USER, { client: mockPoolClient(), nowSec: NOW });
  assert.equal(state.deployed, true);
  assert.equal(state.launchToken, TOKEN);
  assert.equal(state.feeRouter, XLAYER_MAINNET_ADDRESSES.FeeRouter);
  assert.equal(state.rewardAsset, ZERO_ADDRESS);
  assert.equal(state.totalEligibleSupply, 1_000_000n * 10n ** 18n);
  assert.equal(state.eligibleBalance, 250_000n * 10n ** 18n);
  assert.equal(state.accountExcluded, false);
  assert.equal(state.pendingDividends, 950n);
  assert.equal(state.totalReceived, 5_000n);
  assert.equal(state.undistributed, 40n);
  assert.equal(state.totalClaimed, 1_200n);
  assert.equal(state.totalDistributed, 250n);
  assert.equal(state.stream.lastRoundAmount, 1_000n);
  assert.equal(state.stream.roundStart, NOW - 21_600n);
  assert.equal(state.stream.earliestClose, NOW + 64_800n);
  assert.equal(state.stream.secondsUntilEarliestClose, 64_800n);
  assert.equal(state.roundsPaid, null);

  const anon = await getDividendPoolState(POOL, undefined, { client: mockPoolClient(), nowSec: NOW });
  assert.equal(anon.account, null);
  assert.equal(anon.eligibleBalance, 0n);
  assert.equal(anon.pendingDividends, 0n);
});

test("getDividendStreamInfo, getPendingDividends and getBatchPendingDividends read the automatic pool", async () => {
  const stream = await getDividendStreamInfo(POOL, { client: mockPoolClient(), nowSec: NOW + 70_000n });
  assert.equal(stream.deployed, true);
  assert.equal(stream.streamTotal, 1_000n);
  assert.equal(stream.secondsUntilEarliestClose, 0n);
  assert.equal(stream.lastRoundAmount, 1_000n);

  const undeployed = await getDividendStreamInfo(POOL, { client: { getCode: async () => "0x" } });
  assert.equal(undeployed.deployed, false);
  assert.equal(undeployed.lastRoundAmount, 0n);

  assert.equal(await getPendingDividends(POOL, USER, { client: mockPoolClient() }), 950n);
  assert.equal(await getPendingDividends(POOL, USER, { client: { getCode: async () => undefined } }), 0n);
  assert.deepEqual(await getBatchPendingDividends(POOL, [USER, CREATOR], { client: mockPoolClient() }), [10n, 20n]);
  assert.deepEqual(await getBatchPendingDividends(POOL, [], { client: mockPoolClient() }), []);
});

test("roundInfo, currentRoundInfo, roundWeight(user), failedPayoutOf, reclaimExpired and dividend collect routing", async () => {
  const mockClient = {
    readContract: async ({ functionName, args }) => {
      if (functionName === "roundInfo") {
        assert.deepEqual(args, [2n]);
        return [1234n, 5678n, 1700000000n, 1700000600n, 999999n, 1000000000000000000n];
      }
      if (functionName === "currentRoundInfo") {
        return [3n, 1700000600n, 1700000900n, 555555n, 250000000000000000n, 1000000000000000000n, 1700000600n];
      }
      if (functionName === "roundWeight") {
        assert.deepEqual(args, [USER]);
        return [111111n, 555555n];
      }
      if (functionName === "failedPayoutOf") {
        assert.deepEqual(args, [USER]);
        return [42n, 1700000100n];
      }
      throw new Error("unexpected fn: " + functionName);
    },
  };

  const info = await getDividendRoundInfo(POOL, 2n, { client: mockClient });
  assert.equal(info?.roundId, 2n);
  assert.equal(info?.distributed, 1000000000000000000n);
  assert.equal(info?.endTime, 1700000600n);

  const cur = await getDividendCurrentRoundInfo(POOL, { client: mockClient });
  assert.equal(cur?.roundId, 3n);
  assert.equal(cur?.earliestClose, 1700000900n);
  assert.equal(cur?.waitingRewards, 250000000000000000n);

  const rw = await getDividendRoundWeight(POOL, USER, { client: mockClient });
  assert.deepEqual(rw, { userWeight: 111111n, totalWeight: 555555n });

  const fp = await getDividendFailedPayout(POOL, USER, { client: mockClient });
  assert.deepEqual(fp, { amount: 42n, failedAt: 1700000100n });

  const reclaim = decodeFunctionData({ abi: holderDividendPoolAbi, data: encodeReclaimExpiredDividends(USER) });
  assert.equal(reclaim.functionName, "reclaimExpired");
  assert.equal(reclaim.args[0], USER);

  const batchReclaim = decodeFunctionData({ abi: holderDividendPoolAbi, data: encodeBatchReclaimExpiredDividends([USER, CREATOR]) });
  assert.equal(batchReclaim.functionName, "batchReclaimExpired");
  assert.deepEqual(batchReclaim.args[0], [USER, CREATOR]);

  // Dividend token collect routes to pool.syncRewards(), non-dividend routes to LpLocker.collectFeesForToken
  const divCollect = encodeCollectTokenFeesCall(TOKEN, POOL);
  assert.equal(divCollect.to, POOL);
  assert.equal(divCollect.data, toFunctionSelector("syncRewards()"));

  const stdCollect = encodeCollectTokenFeesCall(TOKEN, null);
  assert.equal(stdCollect.to, XLAYER_MAINNET_ADDRESSES.LpLocker);
});

