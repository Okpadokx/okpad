import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PAIR_COINS, QUOTE_ASSETS, QUOTE_CATEGORIES, XLAYER_MAINNET_ADDRESSES, pairCoinNote, pairCoinQuote, quoteCategory, takesPairCoins } from "../dist/index.js";

const rowsIn = (file) => {
  const text = fs.readFileSync(path.resolve(import.meta.dirname, "../..", file), "utf8");
  return /pair-coins:start\n([\s\S]*?) *\/\/ pair-coins:end/.exec(text)[1];
};

test("the site and the SDK list the same pair coins", () => {
  assert.equal(rowsIn("sdk/src/pairCoins.ts"), rowsIn("web/lib/pairCoins.ts"));
});

test("pair coins are only offered on V1.6, and never while the list is empty", () => {
  const offered = QUOTE_ASSETS.filter((quote) => quote.kind === "coin").length;
  assert.equal(offered, takesPairCoins() ? PAIR_COINS.length : 0);
  assert.equal(QUOTE_CATEGORIES.includes("okpad"), offered > 0);
  assert.equal(takesPairCoins("0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529"), false);
  assert.equal(takesPairCoins("0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe"), true);
});

test("a pair coin has 18 decimals, its own category and the route through its own pool", () => {
  const coin = { symbol: "USDC", name: "Not a dollar", address: "0x1111111111111111111111111111111111111cA7", presets: ["15000000000000000000000000", "2", "3"] };
  const okb = pairCoinQuote({ ...coin, base: "OKB" });
  assert.equal(okb.decimals, 18);
  assert.equal(quoteCategory(okb), "okpad");
  assert.deepEqual(okb.hop, { token: coin.address, feeIn: 10_000, feeOut: 0 });
  assert.deepEqual(okb.presets.map((preset) => preset.amount), [15_000_000n * 10n ** 18n, 2n, 3n]);
  assert.deepEqual(pairCoinQuote({ ...coin, base: "USDG" }).hop, { token: XLAYER_MAINNET_ADDRESSES.USDG, feeIn: 500, feeOut: 10_000 });
  assert.equal(pairCoinNote("CAT"), "This coin is priced in CAT. If CAT falls, this coin's dollar value falls too.");
});
