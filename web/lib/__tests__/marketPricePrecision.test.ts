/** Low prices on 6, 8 and 9 decimal pairs must keep fractional quote units. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import type { TokenRow, TradeTapeItem } from "../rpc.ts";
import { tokenPriceText, formatQuote, quotePerToken } from "../format.ts";
import type { SnapshotToken } from "../snapshotCodec.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { humanQuotePrice, priceFromSqrt, marketCapFromSqrt, price18FromSwap, pricePrecisionFor } = await import("../rpc.ts");
const { tokenFromJson, tokenToJson } = await import("../snapshotCodec.ts");

const SUPPLY = 1_000_000_000n * 10n ** 18n;

function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
}

/** sqrtPriceX96 for rawQuotePerToken quote smallest-units per whole (1e18 raw) token, in either pool order. */
function sqrtFor(rawQuotePerToken: number, tokenIsToken0: boolean): bigint {
  const quote = BigInt(Math.round(rawQuotePerToken * 1e12));
  const token = 10n ** 18n * 10n ** 12n;
  return tokenIsToken0 ? isqrt((quote * 2n ** 192n) / token) : isqrt((token * 2n ** 192n) / quote);
}

function close(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= Math.abs(expected) * 1e-6;
}

function humanFromStoredPrice(price: bigint, quoteDecimals: number): number {
  return Number(price) / 10 ** (quoteDecimals + pricePrecisionFor(quoteDecimals));
}

test("low prices on 6, 8 and 9 decimal pairs keep their fractional quote units, in both pool orders", () => {
  // 0.3 quote smallest-units per token: below 1, so a whole-unit price rounded to 0.
  for (const quoteDecimals of [6, 8, 9]) {
    for (const tokenIsToken0 of [true, false]) {
      const price = priceFromSqrt(sqrtFor(0.3, tokenIsToken0), tokenIsToken0, 18, quoteDecimals);
      assert.ok(price > 0n, "price rounded to 0 for " + quoteDecimals + " decimals, token0=" + tokenIsToken0);
      const human = humanFromStoredPrice(price, quoteDecimals);
      assert.ok(close(human, 0.3 / 10 ** quoteDecimals), "got " + human + " for " + quoteDecimals + " decimals");
    }
  }
});

test("a price that is not a whole number of quote smallest-units is not rounded", () => {
  const price = priceFromSqrt(sqrtFor(3.7, true), true, 18, 6);
  assert.ok(close(humanFromStoredPrice(price, 6), 3.7e-6), "got " + humanFromStoredPrice(price, 6));
});

test("18 decimal pairs keep the same displayed price and market cap as before", () => {
  const price = priceFromSqrt(sqrtFor(31_945_418_813, true), true, 18, 18);
  assert.ok(close(humanQuotePrice(price, 18), 31_945_418_813 / 1e18));
  const row = { priceUsd: 0, price, quoteDecimals: 18, quoteSymbol: "OKB" };
  assert.equal(tokenPriceText(row), "0.0₇319 OKB");
});

test("zero price stays zero", () => {
  assert.equal(priceFromSqrt(0n, true, 18, 6), 0n);
  assert.equal(tokenPriceText({ priceUsd: 0, price: 0n, quoteDecimals: 6, quoteSymbol: "USDC" }), "No price yet");
});

test("very large prices stay correct", () => {
  const price = priceFromSqrt(sqrtFor(1_000_000 * 1e6, false), false, 18, 6);
  assert.ok(close(humanFromStoredPrice(price, 6), 1_000_000));
});

test("low pair price and market cap are shown with subscript zeros instead of 0", () => {
  const price = 3n * 10n ** 12n; // 3 USDC smallest-units, stored with 12 extra decimals
  const token = { priceUsd: 0, price, pricePrecision: 12, quoteDecimals: 6, quoteSymbol: "USDC" };
  assert.equal(tokenPriceText(token), "0.0₅3 USDC");
  const tiny = { ...token, price: price / 10n }; // 0.0000003 USDC
  assert.equal(tokenPriceText(tiny), "0.0₆3 USDC");
  const marketCap = 300_000_000n; // 300 USDC in raw units
  assert.equal(formatQuote(marketCap, 6), "300");
  assert.equal(formatQuote(30n, 6) + " USDC", "0.0₄3 USDC");
  const card = readFileSync(new URL("../../components/home/TokenCard.tsx", import.meta.url), "utf8");
  assert.match(card, /formatQuote\(token\.marketCap, token\.quoteDecimals\)/);
  const og = readFileSync(new URL("../../app/api/og/token/[address]/route.tsx", import.meta.url), "utf8");
  assert.match(og, /splitQuoteAmount\(token\.marketCap, token\.quoteDecimals/);
});

test("a token page showing price without market cap keeps a price below one smallest unit", () => {
  const price = priceFromSqrt(sqrtFor(0.3, true), true, 18, 6);
  const row = { priceUsd: 0, price, pricePrecision: 12, quoteDecimals: 6, quoteSymbol: "USDC" };
  assert.notEqual(tokenPriceText(row), "No price yet");
  assert.ok(close(quotePerToken(row), 3e-7), "got " + quotePerToken(row));
  assert.equal(tokenPriceText({ ...row, price: 3n * 10n ** 11n }), "0.0₆3 USDC");
});

test("rows saved before the scale existed are still read in their old units", () => {
  const old = { priceUsd: 0, price: 3n, quoteDecimals: 6, quoteSymbol: "USDC" };
  assert.equal(tokenPriceText(old), "0.0₅3 USDC");
  const base = { createdAt: "1", positionId: "1", startingMcOkb: "1", startingMc: "1", totalSupply: "1", price: "3", marketCap: "3", volumeOkb: "0", liquidity: "0", quoteUsd: "0", priceUsd: "0", marketCapUsd: "0", volume24hUsd: "0", priceChange24hPct: null, txns24h: { buys: 0, sells: 0 } };
  const decoded = tokenFromJson(base as unknown as SnapshotToken);
  assert.equal(decoded.pricePrecision ?? 0, 0);
  assert.equal(decoded.price, 3n);
});

test("swap prices for the fallback chart are in quote units for 6, 8, 9 and 18 decimal pairs", () => {
  for (const quoteDecimals of [6, 8, 9, 18]) {
    const token = { tokenIsToken0: true, tokenDecimals: 18, quoteDecimals } as unknown as TokenRow;
    const swap = { sqrtPriceX96: sqrtFor(2_500_000, true), okb: 0n, tokens: 0n } as unknown as TradeTapeItem;
    const chart = price18FromSwap(token, swap);
    assert.ok(close(Number(chart) / 1e18, 2_500_000 / 10 ** quoteDecimals), "chart price wrong for " + quoteDecimals + " decimals");
  }
});

test("share-image market caps of old snapshots keep their old units", () => {
  const old = tokenFromJson({ createdAt: "1", positionId: "1", startingMcOkb: "1", startingMc: "1", totalSupply: "1", price: "3", marketCap: "300000000", volumeOkb: "0", liquidity: "0", quoteUsd: "0", priceUsd: "0", marketCapUsd: "0", volume24hUsd: "0", priceChange24hPct: null, txns24h: { buys: 0, sells: 0 }, quoteDecimals: 6, quoteSymbol: "USDC" } as unknown as SnapshotToken);
  assert.equal(formatQuote(old.marketCap, old.quoteDecimals), "300");
  const fresh = tokenFromJson({ ...tokenToJson({ ...old, pricePrecision: 12, price: 3n * 10n ** 12n }), marketCap: "300000000" } as unknown as SnapshotToken);
  assert.equal(formatQuote(fresh.marketCap, fresh.quoteDecimals), "300");
  assert.equal(quotePerToken({ ...fresh, marketCap: 0n, totalSupply: 0n }), 0.000003);
  const og = readFileSync(new URL("../../app/api/og/token/[address]/route.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(og, /quoteDecimals \+ 18/);
  assert.match(og, /splitQuoteAmount\(token\.marketCap, token\.quoteDecimals/);
});

test("market cap is not scaled a second time", () => {
  const sqrtPriceX96 = sqrtFor(3.7, true);
  const marketCap = marketCapFromSqrt(sqrtPriceX96, true, SUPPLY);
  assert.ok(marketCap > 3_000_000_000n && marketCap < 4_000_000_000n, "marketCap " + marketCap);
  assert.equal(formatQuote(marketCap, 6), "3,700");
});
