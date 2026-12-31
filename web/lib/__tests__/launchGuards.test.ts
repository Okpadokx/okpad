import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { computeMetricsResponse } from "../metrics/aggregate.ts";
import type { IndexedMetricsEvents, OnChainProtocolState } from "../metrics/types.ts";
import { pickListed } from "../publicList.ts";
import type { SnapshotToken } from "../snapshotCodec.ts";
import { timestampIso } from "../format.ts";
import { walletNetworkState } from "../walletNetwork.ts";
import { cleanDisplayText } from "../tokenText.ts";
import { launchGasLimit, LAUNCH_GAS_CAP, withGasBuffer } from "../gasBuffer.ts";
import type { Address } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const wokb = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
const quote = "0x2222222222222222222222222222222222222222" as Address;
const token = "0x3333333333333333333333333333333333333333" as Address;
const zero = "0x0000000000000000000000000000000000000000" as Address;

function metrics(completeHistory = true, updateTimestamp = 200, quoteDecimals = 0) {
  const state: OnChainProtocolState = {
    latestBlock: 30n, latestTimestamp: 300, launchFeeOKB: 10n ** 17n,
    wokb, mainToken: zero, mainTokenLocked: false, mainTokenDecimals: 18,
    pendingBuybackOKB: 0n, pendingBuybackByQuote: {}, totalOkbSpentOnBuybacks: 0n,
    totalMainTokenBurned: 0n, feeBps: 100, creatorBps: 7000, treasuryBps: 1000, buybackBps: 2000,
    tokens: [{
      address: token, creator: zero, feeRecipient: zero, pool: zero, quote,
      quoteDecimals, tokenIsToken0: true, extraTaxBps: 0, createdAt: 100, dividendPool: null,
    }],
    quotes: [], dividendPools: [],
  };
  const events: IndexedMetricsEvents = {
    feeRouted: [], buybacks: [], dividendEvents: [],
    swaps: [{
      pool: zero, token, quote, quoteVolume: 5n, blockNumber: 10n,
      timestamp: 100, txHash: "0x01" as `0x${string}`, logIndex: 0,
    }],
    launchFeeUpdates: [{ launchFeeOKB: 10n ** 17n, blockNumber: 20n, timestamp: updateTimestamp }],
    scannedFromBlock: 1n, scannedToBlock: 30n, deployBlock: 1n, completeHistory,
  };
  return computeMetricsResponse({
    state, events, usdPricesByAddress: { [wokb.toLowerCase()]: 50, [quote]: 2 }, nowMs: 300_000, includeHiddenTokens: true,
  });
}

test("launch fees before the first update use the factory initial fee", () => {
  assert.equal(metrics().totals.launchFeesUsd, 0.5);
});

test("an unobserved historical fee is unknown when history is incomplete", () => {
  assert.equal(metrics(false).totals.launchFeesUsd, null);
});

test("observed updates apply to later launches even with incomplete history", () => {
  assert.equal(metrics(false, 50).totals.launchFeesUsd, 5);
});

test("a launch at the same timestamp as a fee update has unknown ordering", () => {
  assert.equal(metrics(true, 100).totals.launchFeesUsd, null);
});

test("zero-decimal quotes keep their scale in metrics", () => {
  assert.equal(metrics().totals.volumeUsd, 10);
});

test("a zero-decimal trade keeps its quote scale", async () => {
  const { onchainSwapToMarketTrade } = await import("../marketData.ts");
  const row = { quoteDecimals: 0, tokenDecimals: 18, quoteUsd: 2, quoteSymbol: "Q", priceUsd: 0, tokenIsToken0: true };
  const swap = { token, okb: 5n, tokens: 10n ** 18n, txHash: "0x01", kind: "buy", trader: zero, blockNumber: 1n, timestamp: 100 };
  const trade = onchainSwapToMarketTrade(row as never, swap as never);
  assert.equal(trade.quoteAmount, 5);
  assert.equal(trade.volumeUsd, 10);
});

function listRow(id: number, decimals: number, balance: string): SnapshotToken {
  return {
    address: "0x" + id.toString(16).padStart(40, "0"),
    name: "Coin " + id, symbol: "C" + id, metadataURI: "",
    quoteDecimals: decimals, poolQuoteBalance: balance, quoteUsd: "1",
    marketCap: "0", startingMc: "1", marketCapUsd: "0", volume24hUsd: "0",
    txns24h: { buys: 0, sells: 0 },
  } as SnapshotToken;
}

test("the public list ranks pool value with the full decimal count", () => {
  const low = listRow(1, 40, (10n ** 37n).toString());
  const high = listRow(2, 36, (2n * 10n ** 36n).toString());
  const rest = [3, 4, 5, 6].map((id) => listRow(id, 18, "0"));
  const listed = pickListed([low, high, ...rest], 5);
  assert.ok(listed.includes(high));
  assert.ok(!listed.includes(low));
});

test("chain timestamps outside the date range are omitted", () => {
  assert.equal(timestampIso(0n), null);
  assert.equal(timestampIso(-1n), null);
  assert.equal(timestampIso(1n), "1970-01-01T00:00:01.000Z");
  assert.equal(timestampIso(8_640_000_000_001n), null);
});

test("wallet network states distinguish a missing chain from a wrong chain", () => {
  assert.equal(walletNetworkState(false, null, 196), "disconnected");
  assert.equal(walletNetworkState(true, null, 196), "unknown");
  assert.equal(walletNetworkState(true, 1, 196), "wrong");
  assert.equal(walletNetworkState(true, 196, 196), "ready");
});

test("display text and gas buffers reject invalid limits", () => {
  assert.equal(cleanDisplayText("hello", 0), "");
  assert.equal(cleanDisplayText("hello", Number.NaN), "");
  assert.throws(() => withGasBuffer(-1n), RangeError);
  assert.throws(() => launchGasLimit(-1n), RangeError);
  assert.equal(launchGasLimit(LAUNCH_GAS_CAP), LAUNCH_GAS_CAP);
});

test("a hop route is refused when the token is the quote or wrapped OKB", async () => {
  const { hopPath } = await import("../hopPath.ts");
  const usdc = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as Address;
  assert.equal(hopPath(usdc, usdc, true), null);
  assert.equal(hopPath(usdc, wokb, false), null);
  assert.match(hopPath(usdc, token, true) ?? "", /^0x[0-9a-f]+$/i);
});
