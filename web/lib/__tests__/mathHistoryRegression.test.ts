import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import type { Address } from "viem";
import { computeMetricsResponse } from "../metrics/aggregate.ts";
import type { IndexedMetricsEvents, OnChainProtocolState } from "../metrics/types.ts";
import type { TokenRow, TradeTapeItem } from "../rpc.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { onchainSwapToMarketTrade } = await import("../marketData.ts");

const wokb = "0x1111111111111111111111111111111111111111" as Address;
const quote = "0x2222222222222222222222222222222222222222" as Address;
const token = "0x3333333333333333333333333333333333333333" as Address;
const zero = "0x0000000000000000000000000000000000000000" as Address;

function metrics(completeHistory = true, updateTimestamp = 200) {
  const state: OnChainProtocolState = {
    latestBlock: 30n, latestTimestamp: 300, launchFeeOKB: 10n ** 17n,
    wokb, mainToken: zero, mainTokenLocked: false, mainTokenDecimals: 18,
    pendingBuybackOKB: 0n, pendingBuybackByQuote: {}, totalOkbSpentOnBuybacks: 0n,
    totalMainTokenBurned: 0n, feeBps: 100, creatorBps: 7000, treasuryBps: 1000, buybackBps: 2000,
    tokens: [{ address: token, creator: zero, feeRecipient: zero, pool: zero, quote,
      quoteDecimals: 0, tokenIsToken0: true, extraTaxBps: 0, createdAt: 100, dividendPool: null }],
    quotes: [], dividendPools: [],
  };
  const events: IndexedMetricsEvents = {
    feeRouted: [], buybacks: [], dividendEvents: [],
    swaps: [{ pool: zero, token, quote, quoteVolume: 5n, blockNumber: 10n,
      timestamp: 100, txHash: "0x01", logIndex: 0 }],
    launchFeeUpdates: [{ launchFeeOKB: 10n ** 17n, blockNumber: 20n, timestamp: updateTimestamp }],
    scannedFromBlock: 1n, scannedToBlock: 30n, deployBlock: 1n, completeHistory,
  };
  return computeMetricsResponse({ state, events, usdPricesByAddress: {
    [wokb]: 50, [quote]: 2,
  }, nowMs: 300_000, includeHiddenTokens: true });
}

test("launch fees before the first update use the factory initial fee", () => {
  assert.equal(metrics().totals.launchFeesUsd, 0.5);
});

test("unobserved historical fee is unknown when history is incomplete", () => {
  assert.equal(metrics(false).totals.launchFeesUsd, null);
});

test("observed updates apply to later launches even with incomplete history", () => {
  assert.equal(metrics(false, 50).totals.launchFeesUsd, 5);
});

test("a launch at the same timestamp as a fee update has unknown ordering", () => {
  assert.equal(metrics(true, 100).totals.launchFeesUsd, null);
});

test("zero-decimal quotes retain their scale in metrics", () => {
  assert.equal(metrics().totals.volumeUsd, 10);
});

test("zero-decimal quotes retain their scale in the trade tape", () => {
  const row = { quoteDecimals: 0, tokenDecimals: 18, quoteUsd: 2, quoteSymbol: "Q",
    priceUsd: 0, tokenIsToken0: true } as TokenRow;
  const swap = { token, okb: 5n, tokens: 10n ** 18n, txHash: "0x01", kind: "buy",
    trader: zero, blockNumber: 1n, timestamp: 100 } as TradeTapeItem;
  const trade = onchainSwapToMarketTrade(row, swap);
  assert.equal(trade.quoteAmount, 5);
  assert.equal(trade.volumeUsd, 10);
  assert.equal(trade.priceUsd, 10);
});
