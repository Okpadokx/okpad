import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { tokenPriceText, volumeText } from "../format.ts";

const row = { priceUsd: 0, price: 31_945_418_813n, quoteDecimals: 18, quoteSymbol: "OKB" };

test("a token's price is never shown as $0 when the dollar price is unknown", () => {
  assert.equal(tokenPriceText({ ...row, priceUsd: 0.0000027 }), "$0.0₅27");
  assert.equal(tokenPriceText(row), "0.0₇319 OKB");
  assert.equal(tokenPriceText({ ...row, price: 3n, quoteDecimals: 6, quoteSymbol: "USDC" }), "0.0₅3 USDC");
  assert.equal(tokenPriceText({ ...row, price: 0n }), "No price yet");
});

test("trades without a dollar price are unknown volume, no trades are zero", () => {
  assert.equal(volumeText(0, 0), "$0");
  assert.equal(volumeText(0, 3), "Unknown");
  assert.equal(volumeText(12.5, 3), "$12.50");
});

test("no component prints a token's dollar price without the fallback", () => {
  const files = (readdirSync(new URL("../../components", import.meta.url), { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
  for (const file of files) assert.doesNotMatch(readFileSync(new URL("../../components/" + file, import.meta.url), "utf8"), /formatUsdPrice\(token\.priceUsd\)/, file);
});
