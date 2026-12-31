import assert from "node:assert/strict";
import test from "node:test";
import type { Address } from "viem";
import { computeMetricsResponse } from "../metrics/aggregate.ts";
import type { IndexedMetricsEvents, OnChainProtocolState } from "../metrics/types.ts";

const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const TOKEN = "0x1111111111111111111111111111111111111111" as Address;
const CREATOR = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const POOL = "0x0101010101010101010101010101010101010101" as Address;
const FACTORY = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe";
const ROUTER = "0x8F8C14014d215aD892454F93cfbb925073b1B8cF";

function state(): OnChainProtocolState {
  return {
    latestBlock: 100n,
    latestTimestamp: 1_798_569_600,
    launchFeeOKB: 10n ** 16n,
    wokb: WOKB,
    mainToken: TOKEN,
    mainTokenLocked: true,
    mainTokenDecimals: 18,
    pendingBuybackOKB: 0n,
    pendingBuybackByQuote: {},
    totalOkbSpentOnBuybacks: 2n * 10n ** 18n,
    totalMainTokenBurned: 5n * 10n ** 18n,
    feeBps: 100,
    creatorBps: 7000,
    treasuryBps: 1000,
    buybackBps: 2000,
    tokens: [{
      address: TOKEN,
      creator: CREATOR,
      feeRecipient: CREATOR,
      pool: POOL,
      quote: WOKB,
      quoteDecimals: 18,
      tokenIsToken0: true,
      extraTaxBps: 0,
      createdAt: 1,
      dividendPool: null,
    }],
    quotes: [{ address: WOKB, symbol: "OKB", decimals: 18, isNativeOkb: true }],
    dividendPools: [],
  };
}

function events(): IndexedMetricsEvents {
  return {
    feeRouted: [{
      kind: "okb",
      token: TOKEN,
      quote: WOKB,
      feeRecipient: CREATOR,
      totalFee: 10n ** 18n,
      creatorShare: 7n * 10n ** 17n,
      treasuryShare: 10n ** 17n,
      buybackShare: 2n * 10n ** 17n,
      blockNumber: 90n,
      timestamp: 1_798_569_000,
      txHash: "0x11",
      logIndex: 0,
    }],
    swaps: [],
    buybacks: [{
      kind: "okb",
      quote: WOKB,
      spent: 2n * 10n ** 18n,
      okbEquivalent: 2n * 10n ** 18n,
      tokensBurned: 5n * 10n ** 18n,
      blockNumber: 91n,
      timestamp: 1_798_569_100,
      txHash: "0x22",
      logIndex: 0,
    }],
    launchFeeUpdates: [],
    dividendEvents: [{
      pool: POOL,
      launchToken: TOKEN,
      rewardAsset: WOKB,
      kind: "claimed",
      amount: 3n * 10n ** 17n,
      blockNumber: 92n,
      timestamp: 1_798_569_200,
      txHash: "0x33",
      logIndex: 0,
    }],
    scannedFromBlock: 1n,
    scannedToBlock: 100n,
    completeHistory: true,
  };
}

test("proof figures come from the same metrics parts and keep each burn transaction", () => {
  const res = computeMetricsResponse({
    state: state(),
    events: events(),
    suite: { label: "current", legacy: false, factory: FACTORY, feeRouter: ROUTER },
    usdPricesByAddress: { okb: 50, [WOKB.toLowerCase()]: 50 },
    nowMs: 1_798_569_600_000,
    includeHiddenTokens: true,
  });
  assert.equal(res.proof.versions.length, 1);
  const row = res.proof.versions[0]!;
  assert.equal(row.version, "V1.6");
  assert.equal(row.buybackOkb, "2");
  assert.equal(row.tokensBurned, "5");
  assert.equal(row.treasuryOkb, "0.1");
  assert.equal(row.creatorOkb, "0.7");
  assert.equal(row.holderPayoutOkb, "0.3");
  assert.equal(row.burns[0]?.txHash, "0x22");
  assert.equal(row.holderPayouts[0]?.txHash, "0x33");
  assert.equal(row.feeRouter, ROUTER);
});
