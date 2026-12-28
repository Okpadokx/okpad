import test from "node:test";
import assert from "node:assert/strict";
import {
  DIVIDEND_ACC_PRECISION,
  DIVIDEND_NATIVE_ASSET,
  ZERO_ADDRESS,
  computeProRataDividend,
  encodeClaimAllDividends,
  encodeClaimDividends,
  encodeDeployDividendPool,
  encodeStakeDividendTokens,
  encodeSyncDividendRewards,
  encodeUnstakeDividendTokens,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  resolveDividendFeeRecipient,
} from "../dist/index.js";

const CREATOR = "0x1111111111111111111111111111111111111111";
const POOL = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x3333333333333333333333333333333333333333";

test("binary dividend toggle routes 100% of 70% creator share to pool or creator", () => {
  const on = resolveDividendFeeRecipient({
    holderDividendsEnabled: true,
    creatorFeeRecipient: CREATOR,
    predictedDividendPool: POOL,
  });
  assert.equal(on.holderDividendsEnabled, true);
  assert.equal(on.feeRecipient, POOL);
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
