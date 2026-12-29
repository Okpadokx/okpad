import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData } from "viem";
import {
  DIVIDEND_ACC_PRECISION,
  DIVIDEND_NATIVE_ASSET,
  XLAYER_MAINNET_ADDRESSES,
  ZERO_ADDRESS,
  computeProRataDividend,
  encodeClaimAllDividends,
  encodeClaimDividends,
  encodeClaimDividendsCalldata,
  encodeDeployDividendPool,
  encodeStakeCalldata,
  encodeStakeDividendTokens,
  encodeSyncDividendRewards,
  encodeSyncRewardsCalldata,
  encodeUnstakeCalldata,
  encodeUnstakeDividendTokens,
  getDividendPoolForToken,
  getDividendPoolState,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  resolveDividendFeeRecipient,
} from "../dist/index.js";

const CREATOR = "0x1111111111111111111111111111111111111111";
const POOL = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x3333333333333333333333333333333333333333";
const USER = "0x4444444444444444444444444444444444444444";
const USDC = XLAYER_MAINNET_ADDRESSES.USDC;

test("binary dividend toggle routes 100% of 70% creator share to the dividend factory (V1.3) or creator", () => {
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

test("pro-rata dividend math matches on-chain 1e27 precision", () => {
  assert.equal(DIVIDEND_ACC_PRECISION, 10n ** 27n);
  assert.equal(DIVIDEND_NATIVE_ASSET, ZERO_ADDRESS);

  const reward = 7_000_000_000_000_000_000n; // 7 OKB
  const total = 1_000_000n * 10n ** 18n;
  const alice = computeProRataDividend({ rewardAmount: reward, userStake: 500_000n * 10n ** 18n, totalStaked: total });
  const bob = computeProRataDividend({ rewardAmount: reward, userStake: 300_000n * 10n ** 18n, totalStaked: total });
  const carol = computeProRataDividend({ rewardAmount: reward, userStake: 200_000n * 10n ** 18n, totalStaked: total });

  assert.equal(alice, 3_500_000_000_000_000_000n);
  assert.equal(bob, 2_100_000_000_000_000_000n);
  assert.equal(carol, 1_400_000_000_000_000_000n);
  assert.equal(alice + bob + carol, reward);

  // Zero edge cases never throw
  assert.equal(computeProRataDividend({ rewardAmount: reward, userStake: 0n, totalStaked: total }), 0n);
  assert.equal(computeProRataDividend({ rewardAmount: reward, userStake: 1n, totalStaked: 0n }), 0n);
});

test("dividend calldata encoders produce valid hex selectors and ABIs expose core methods", () => {
  assert.match(encodeDeployDividendPool(TOKEN), /^0x[0-9a-f]{72}$/i);
  assert.match(encodeStakeDividendTokens(1000n), /^0x[0-9a-f]{72}$/i);
  assert.match(encodeUnstakeDividendTokens(500n), /^0x[0-9a-f]{72}$/i);
  assert.match(encodeClaimDividends(), /^0x[0-9a-f]{8}$/i);
  assert.match(encodeClaimAllDividends(), /^0x[0-9a-f]{8}$/i);
  assert.match(encodeSyncDividendRewards(), /^0x[0-9a-f]{8}$/i);

  const factoryFns = new Set(holderDividendFactoryAbi.filter((x) => x.type === "function").map((x) => x.name));
  assert.ok(factoryFns.has("predictPool"));
  assert.ok(factoryFns.has("deployPool"));
  assert.ok(factoryFns.has("ensurePool"));

  const poolFns = new Set(holderDividendPoolAbi.filter((x) => x.type === "function").map((x) => x.name));
  assert.ok(poolFns.has("stake"));
  assert.ok(poolFns.has("unstake"));
  assert.ok(poolFns.has("syncRewards"));
  assert.ok(poolFns.has("claim"));
  assert.ok(poolFns.has("claimAll"));
});

test("encodeStakeCalldata / encodeUnstakeCalldata / encodeClaimDividendsCalldata / encodeSyncRewardsCalldata roundtrip cleanly", () => {
  const stakeHex = encodeStakeCalldata(123456n);
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: stakeHex }), {
    functionName: "stake",
    args: [123456n],
  });
  assert.throws(() => encodeStakeCalldata(0n), RangeError);
  assert.throws(() => encodeStakeCalldata(-1n), RangeError);

  const unstakeHex = encodeUnstakeCalldata(789n);
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: unstakeHex }), {
    functionName: "unstake",
    args: [789n],
  });
  assert.throws(() => encodeUnstakeCalldata(0n), RangeError);

  const claimNative = encodeClaimDividendsCalldata();
  assert.equal(claimNative, encodeClaimDividendsCalldata(ZERO_ADDRESS));
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: claimNative }), {
    functionName: "claim",
    args: undefined,
  });

  const claimTokenHex = encodeClaimDividendsCalldata(USDC);
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: claimTokenHex }), {
    functionName: "claimToken",
    args: [USDC],
  });
  assert.throws(() => encodeClaimDividendsCalldata("not-an-address"), TypeError);

  const syncNative = encodeSyncRewardsCalldata();
  assert.equal(syncNative, encodeSyncRewardsCalldata(ZERO_ADDRESS));
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: syncNative }), {
    functionName: "syncRewards",
    args: undefined,
  });

  const syncTokenHex = encodeSyncRewardsCalldata(USDC);
  assert.deepEqual(decodeFunctionData({ abi: holderDividendPoolAbi, data: syncTokenHex }), {
    functionName: "syncRewardsToken",
    args: [USDC],
  });
  assert.throws(() => encodeSyncRewardsCalldata("0x1234"), TypeError);
});

test("getDividendPoolForToken resolves deployed and predicted pools from HolderDividendFactory", async () => {
  const deployedClient = {
    readContract: async ({ address, functionName, args }) => {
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
    readContract: async ({ functionName }) => {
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

test("getDividendPoolState reads live pool + account + multi-asset state and handles undeployed pools", async () => {
  const undeployedClient = {
    getCode: async () => undefined,
  };
  const empty = await getDividendPoolState(POOL, USER, { client: undeployedClient });
  assert.equal(empty.deployed, false);
  assert.equal(empty.pool, POOL);
  assert.equal(empty.account, USER);
  assert.equal(empty.totalStaked, 0n);
  assert.equal(empty.userStake, 0n);
  assert.equal(empty.pendingDividends, 0n);
  assert.equal(empty.totalDistributed, 0n);
  assert.deepEqual(empty.assets, []);

  const mockClient = {
    getCode: async () => "0x60806040",
    readContract: async ({ functionName, args }) => {
      switch (functionName) {
        case "launchToken":
          return TOKEN;
        case "feeRouter":
          return XLAYER_MAINNET_ADDRESSES.FeeRouter;
        case "totalStaked":
          return 1_000_000n * 10n ** 18n;
        case "rewardAssets":
          return [ZERO_ADDRESS, USDC];
        case "stakedBalance":
          assert.equal(args[0], USER);
          return 250_000n * 10n ** 18n;
        case "lastStakeBlock":
          return 79_700_000n;
        case "assetState":
          if (args[0] === ZERO_ADDRESS) {
            return [10n ** 27n, 100n, 5_000n, 1_200n, 3_800n];
          }
          return [2n * 10n ** 27n, 0n, 800n, 300n, 500n];
        case "previewPendingRewards":
          if (args[1] === ZERO_ADDRESS) return 950n;
          return 200n;
        default:
          throw new Error("unexpected fn: " + functionName);
      }
    },
  };

  const state = await getDividendPoolState(POOL, USER, { client: mockClient });
  assert.equal(state.deployed, true);
  assert.equal(state.launchToken, TOKEN);
  assert.equal(state.feeRouter, XLAYER_MAINNET_ADDRESSES.FeeRouter);
  assert.equal(state.totalStaked, 1_000_000n * 10n ** 18n);
  assert.equal(state.userStake, 250_000n * 10n ** 18n);
  assert.equal(state.userLastStakeBlock, 79_700_000n);
  assert.equal(state.pendingDividends, 950n);
  assert.equal(state.totalReceived, 5_000n);
  assert.equal(state.undistributed, 100n);
  assert.equal(state.totalDistributed, 4_900n);
  assert.equal(state.totalClaimed, 1_200n);
  assert.equal(state.assets.length, 2);
  assert.equal(state.assets[1].asset, USDC);
  assert.equal(state.assets[1].pendingForAccount, 200n);
  assert.equal(state.assets[1].totalDistributed, 800n);

  // Without account, userStake and pendingDividends are 0n
  const anon = await getDividendPoolState(POOL, undefined, { client: mockClient });
  assert.equal(anon.account, null);
  assert.equal(anon.userStake, 0n);
  assert.equal(anon.pendingDividends, 0n);
  assert.equal(anon.totalDistributed, 4_900n);
});
