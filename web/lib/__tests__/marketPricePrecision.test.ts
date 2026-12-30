import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import type { TokenRow, TradeTapeItem } from "../rpc.ts";
// Helpers added by the fix. On the base commit they are missing, so fall back to the old behaviour
// (no extra scale, chart price unchanged) and let the assertions below show the bug.
const precision = await import("../pricePrecision.ts").catch(() => null);
const PRICE_SCALE_DECIMALS: number = precision?.PRICE_SCALE_DECIMALS ?? 0;
const PRICE_SCALE: bigint = precision?.PRICE_SCALE ?? 1n;
const quotePriceDecimals = (token: { quoteDecimals: number; pricePrecision?: number }): number =>
  precision?.quotePriceDecimals ? precision.quotePriceDecimals(token) : token.quoteDecimals + (Number(token.pricePrecision ?? 0) || 0);
const chartPriceFromSwap = (price: bigint, quoteDecimals: number): bigint => (precision?.chartPriceFromSwap ? precision.chartPriceFromSwap(price, quoteDecimals) : price);
import { tokenPriceText, formatQuote } from "../format.ts";
import type { SnapshotToken } from "../snapshotCodec.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { humanQuotePrice, priceFromSqrt, priceFromSwap } = await import("../rpc.ts");
const { tokenFromJson, tokenToJson } = await import("../snapshotCodec.ts");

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
function sqrtFor(rawQuotePerToken: number, quoteDecimals: number, tokenIsToken0: boolean): bigint {
  void quoteDecimals;
  const quote = BigInt(Math.round(rawQuotePerToken * 1e12));
  const token = 10n ** 18n * 10n ** 12n;
  return tokenIsToken0 ? isqrt((quote * 2n ** 192n) / token) : isqrt((token * 2n ** 192n) / quote);
}

function close(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= Math.abs(expected) * 1e-6;
}

test("low prices on 6, 8 and 9 decimal pairs keep their fractional quote units, in both pool orders", () => {
  // 0.3 quote smallest-units per token: below 1, so the old whole-unit price rounded to 0.
  for (const quoteDecimals of [6, 8, 9]) {
    for (const tokenIsToken0 of [true, false]) {
      const price = priceFromSqrt(sqrtFor(0.3, quoteDecimals, tokenIsToken0), tokenIsToken0, 18, quoteDecimals);
      assert.ok(price > 0n, "price rounded to 0 for " + quoteDecimals + " decimals, token0=" + tokenIsToken0);
      const human = humanQuotePrice(price, quoteDecimals, PRICE_SCALE_DECIMALS);
      assert.ok(close(human, 0.3 / 10 ** quoteDecimals), "got " + human + " for " + quoteDecimals + " decimals");
    }
  }
});

test("a price that is not a whole number of quote smallest-units is not rounded", () => {
  const price = priceFromSqrt(sqrtFor(3.7, 6, true), true, 18, 6);
  assert.ok(close(humanQuotePrice(price, 6, PRICE_SCALE_DECIMALS), 3.7e-6));
});

test("18 decimal pairs keep the same displayed price and market cap as before", () => {
  const price = priceFromSqrt(sqrtFor(31_945_418_813, 18, true), true, 18, 18);
  assert.ok(close(humanQuotePrice(price, 18, PRICE_SCALE_DECIMALS), 31_945_418_813 / 1e18));
  const row = { priceUsd: 0, price, pricePrecision: PRICE_SCALE_DECIMALS, quoteDecimals: 18, quoteSymbol: "OKB" };
  assert.equal(tokenPriceText(row), "0.0₇3₁₉ OKB".replace("₁", "1").replace("₉", "9"));
});

test("zero price stays zero", () => {
  assert.equal(priceFromSqrt(0n, true, 18, 6), 0n);
  assert.equal(tokenPriceText({ priceUsd: 0, price: 0n, pricePrecision: PRICE_SCALE_DECIMALS, quoteDecimals: 6, quoteSymbol: "USDC" }), "No price yet");
});

test("very large prices stay correct", () => {
  const price = priceFromSqrt(sqrtFor(1_000_000 * 1e6, 6, false), false, 18, 6);
  assert.ok(close(humanQuotePrice(price, 6, PRICE_SCALE_DECIMALS), 1_000_000));
});

test("low pair price and market cap are shown with subscript zeros instead of 0", () => {
  const price = 3n * PRICE_SCALE; // 3 USDC smallest-units per token = 0.000003 USDC
  const token = { priceUsd: 0, price, pricePrecision: PRICE_SCALE_DECIMALS, quoteDecimals: 6, quoteSymbol: "USDC" };
  assert.equal(tokenPriceText(token), "0.0₅3 USDC");
  const tiny = { ...token, price: (3n * PRICE_SCALE) / 10n }; // 0.0000003 USDC
  assert.equal(tokenPriceText(tiny), "0.0₆3 USDC");
  const supply = 1_000_000_000n * 10n ** 18n;
  const marketCap = (tiny.price * supply) / 10n ** 18n; // 300 USDC
  assert.equal(formatQuote(marketCap, quotePriceDecimals(tiny)), "300");
  const smallCap = (tiny.price * 100n * 10n ** 18n) / 10n ** 18n; // 0.00003 USDC
  const card = { marketCapUsd: 0, marketCap: smallCap, pricePrecision: PRICE_SCALE_DECIMALS, quoteDecimals: 6, quoteSymbol: "USDC" } as unknown as TokenRow;
  assert.equal(formatQuote(card.marketCap, quotePriceDecimals(card)) + " " + card.quoteSymbol, "0.0₄3 USDC");
  // The card, table, leaderboard and token page all use marketCapText, and both share images use the same scale.
  for (const file of ["../../components/home/TokenCard.tsx", "../../app/token/[address]/opengraph-image.tsx", "../../app/api/og/token/[address]/route.tsx"]) {
    assert.match(readFileSync(new URL(file, import.meta.url), "utf8"), /quotePriceDecimals\(token\)/, file);
  }
});

test("rows saved before the scale existed are still read in their old units", () => {
  const old = { priceUsd: 0, price: 3n, quoteDecimals: 6, quoteSymbol: "USDC" };
  assert.equal(tokenPriceText(old), "0.0₅3 USDC");
  const base = { createdAt: "1", positionId: "1", startingMcOkb: "1", startingMc: "1", totalSupply: "1", price: "3", marketCap: "3", volumeOkb: "0", liquidity: "0", quoteUsd: "0", priceUsd: "0", marketCapUsd: "0", volume24hUsd: "0", priceChange24hPct: null, txns24h: { buys: 0, sells: 0 } };
  const decoded = tokenFromJson(base as unknown as SnapshotToken);
  assert.equal(decoded.pricePrecision ?? 0, 0);
  const fresh = tokenFromJson(tokenToJson({ ...decoded, pricePrecision: PRICE_SCALE_DECIMALS }));
  assert.equal(fresh.pricePrecision, PRICE_SCALE_DECIMALS);
});

test("swap prices for the fallback chart are in quote units for 6, 8, 9 and 18 decimal pairs", () => {
  for (const quoteDecimals of [6, 8, 9, 18]) {
    const token = { tokenIsToken0: true, tokenDecimals: 18, quoteDecimals } as unknown as TokenRow;
    const swap = { sqrtPriceX96: sqrtFor(2_500_000, quoteDecimals, true), okb: 0n, tokens: 0n } as unknown as TradeTapeItem;
    const chart = chartPriceFromSwap(priceFromSwap(token, swap), quoteDecimals);
    assert.ok(close(Number(chart) / 1e18, 2_500_000 / 10 ** quoteDecimals), "chart price wrong for " + quoteDecimals + " decimals");
  }
});

test("share-image market caps of old snapshots without pricePrecision keep their old units", () => {
  // An old cached row: market cap 300 USDC stored as 300000000 quote smallest-units, no pricePrecision.
  const old = tokenFromJson({ createdAt: "1", positionId: "1", startingMcOkb: "1", startingMc: "1", totalSupply: "1", price: "3", marketCap: "300000000", volumeOkb: "0", liquidity: "0", quoteUsd: "0", priceUsd: "0", marketCapUsd: "0", volume24hUsd: "0", priceChange24hPct: null, txns24h: { buys: 0, sells: 0 }, quoteDecimals: 6, quoteSymbol: "USDC" } as unknown as SnapshotToken);
  assert.equal(formatQuote(old.marketCap, quotePriceDecimals(old)), "300");
  const fresh = tokenFromJson({ ...tokenToJson(old), pricePrecision: 18, marketCap: (300000000n * 10n ** 18n).toString() } as unknown as SnapshotToken);
  assert.equal(formatQuote(fresh.marketCap, quotePriceDecimals(fresh)), "300");
  // The OG route must scale by the row's own precision, never by a fixed 18.
  const og = readFileSync(new URL("../../app/api/og/token/[address]/route.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(og, /quoteDecimals \+ PRICE_SCALE_DECIMALS/);
  assert.match(og, /splitQuoteAmount\(token\.marketCap, quotePriceDecimals\(token\)/);
});
