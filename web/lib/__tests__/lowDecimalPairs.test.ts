/** Pairs whose coin has few decimals (USDC 6, xBTC 8, xSOL 9): prices must not be rounded to whole raw units. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address } from "viem";
import { FakeChain } from "./helpers/fakeChain.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { CURRENT_SUITE } = await import("../suites.ts");
const { QUOTE_ASSETS } = await import("../quotes.ts");
const rpc = await import("../rpc.ts");
const { attachUsdPrices } = await import("../prices.ts");
const { tokenPriceText } = await import("../format.ts");
const { onchainSwapToMarketTrade } = await import("../marketData.ts");
const { tokenFromJson, tokenToJson } = await import("../snapshotCodec.ts");

const SUPPLY = 10n ** 27n;
const TOKEN = "0x0000000000000000000000000000000000000901" as Address;

function sqrt(value: bigint): bigint {
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) [x, y] = [y, (y + value / y) / 2n];
  return x;
}

/** Pool price at which the whole supply is worth `cap` raw units of the pair coin. */
const sqrtForCap = (cap: bigint, tokenIsToken0: boolean) => sqrt(tokenIsToken0 ? (cap * 2n ** 192n) / SUPPLY : (SUPPLY * 2n ** 192n) / cap);

const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got / want - 1) < 1e-4, `${what}: got ${got}, want ${want}`);

for (const id of ["OKB", "xBTC", "xSOL", "USDC", "USDG", "wTSLAx"]) {
  const asset = QUOTE_ASSETS.find((q) => q.id === id)!;
  const cap = asset.presets[0]!.amount;
  const human = Number(cap) / 10 ** asset.decimals;
  for (const tokenIsToken0 of [true, false]) {
    test(`a new ${id} pair shows its real price and market cap (token is token${tokenIsToken0 ? 0 : 1})`, async () => {
      const sqrtPriceX96 = sqrtForCap(cap, tokenIsToken0);
      const chain = new FakeChain([
        {
          factory: CURRENT_SUITE.factory,
          feeRouter: CURRENT_SUITE.feeRouter,
          tokens: [{ address: TOKEN, pool: "0x0000000000000000000000000000000000000902", creator: TOKEN, symbol: "LOW", createdAt: 100n, quote: asset.address, quoteDecimals: asset.decimals, sqrtPriceX96, tokenIsToken0 }],
          creatorFees: 0n,
          quoteFees: {},
        },
      ]);
      globalThis.fetch = chain.fetch as typeof fetch;
      const read = await rpc.readLaunchedToken("mainnet", TOKEN);
      assert.ok(read);
      near(Number(read.marketCap) / 10 ** asset.decimals, human, "market cap");

      const [priced] = await attachUsdPrices("mainnet", [read], { [id]: 50 });
      near(priced!.marketCapUsd, human * 50, "market cap in dollars");
      near(priced!.priceUsd, (human * 50) / 1e9, "price in dollars");
      // The browser gets the row as JSON and must reach the same text.
      const shown = tokenPriceText({ ...tokenFromJson(tokenToJson(priced!)), priceUsd: 0 });
      assert.notEqual(shown, "No price yet");

      const swap = { kind: "buy" as const, token: TOKEN, trader: TOKEN, okb: 1n, tokens: 1n, txHash: "0x1" as const, blockNumber: 1n, timestamp: 1, sqrtPriceX96 };
      near(onchainSwapToMarketTrade(priced!, swap).priceUsd, (human * 50) / 1e9, "price of a trade");
      near(Number(rpc.price18FromSwap(priced!, swap)) / 1e18, human / 1e9, "chart point");
    });
  }
}

test("a price without dollars is shown in the pair's coin with its real digits", () => {
  const row = { priceUsd: 0, price: 2n, quoteDecimals: 6, quoteSymbol: "USDG", marketCap: 2_999_230_153n, totalSupply: SUPPLY, tokenDecimals: 18 };
  assert.equal(tokenPriceText(row), "0.0₅299 USDG");
  assert.equal(tokenPriceText({ ...row, price: 0n, marketCap: 6_197_703n, quoteDecimals: 8, quoteSymbol: "xBTC" }), "0.0₁₀619 xBTC");
  assert.equal(tokenPriceText({ ...row, price: 0n, marketCap: 0n }), "No price yet");
});
