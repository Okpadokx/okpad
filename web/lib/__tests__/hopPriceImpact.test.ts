import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computePriceImpactBps,
  HIGH_PRICE_IMPACT_BPS,
  hopSpotQuotePerOkb,
  spotConvertThroughPool,
} from "../tradeMath.ts";
import { hopConversionLegs } from "../tradeMath.ts";
import { quoteByAddress } from "../quotes.ts";

/** sqrtPriceX96 for a pool whose raw price token1/token0 equals num/den. */
function sqrtX96(num: bigint, den: bigint): bigint {
  const target = (num * 2n ** 192n) / den;
  let x = target;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + target / x) / 2n;
  }
  return x;
}

test("spot conversion through a pool follows token0/token1 direction", () => {
  // Pool: 1 OKB = 100 USDC. USDC has 6 decimals, WOKB 18.
  const sqrt = sqrtX96(100n * 10n ** 6n, 10n ** 18n);
  // WOKB is token0: 1 OKB -> ~100 USDC
  const usdcOut = spotConvertThroughPool(10n ** 18n, sqrt, true);
  assert.ok(usdcOut >= 99_999_990n && usdcOut <= 100_000_000n, `got ${usdcOut}`);
  // Reverse direction: 100 USDC -> ~1 OKB
  const okbOut = spotConvertThroughPool(100n * 10n ** 6n, sqrt, false);
  assert.ok(okbOut >= 999_999_000_000_000_000n && okbOut <= 10n ** 18n + 10n ** 12n, `got ${okbOut}`);
  assert.equal(spotConvertThroughPool(0n, sqrt, true), 0n);
  assert.equal(spotConvertThroughPool(10n ** 18n, 0n, true), 0n);
});

test("hop legs mirror the swap path for each quote asset", () => {
  const usdc = hopConversionLegs(quoteByAddress("0xB6CEceAB302E2E4948951eE7843FC24E92933061"));
  assert.deepEqual(usdc?.map((l) => l.fee), [500]);
  const xbtc = hopConversionLegs(quoteByAddress("0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f"));
  assert.equal(xbtc?.length, 2);
  assert.equal(xbtc?.[0].tokenOut.toLowerCase(), "0x4ae46a509f6b1d9056937ba4500cb143933d2dc8");
  assert.equal(xbtc?.[1].tokenOut.toLowerCase(), "0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f");
  // OKB pairs have no hop leg
  assert.equal(hopConversionLegs(quoteByAddress("0xe538905cf8410324e03A5A23C1c177a474D59b2b")), null);
});

test("two-leg hop spot rate multiplies both pools", () => {
  // WOKB -> USDG: 1 OKB = 100 USDG (6d). USDG -> xBTC: 100,000 USDG = 1 xBTC (8d).
  const leg1 = { sqrtPriceX96: sqrtX96(100n * 10n ** 6n, 10n ** 18n), tokenInIsToken0: true };
  const leg2 = { sqrtPriceX96: sqrtX96(10n ** 8n, 100_000n * 10n ** 6n), tokenInIsToken0: true };
  const rate = hopSpotQuotePerOkb([leg1, leg2]);
  // 1 OKB = 100 USDG = 0.001 xBTC = 100,000 raw xBTC units
  assert.ok(rate !== null && rate >= 99_990n && rate <= 100_000n, `got ${rate}`);
  assert.equal(hopSpotQuotePerOkb([]), null);
});

test("OKB multi-hop buy price impact uses the OKB->quote spot rate", () => {
  // 1 OKB = 100 USDC at spot. Token spot price 0.001 USDC (1000 raw) per whole token.
  const hopQuotePerOkb = 100n * 10n ** 6n;
  // Token spot price 0.001 USDC (1000 raw) per whole token, token is token0.
  const poolSpot = { sqrtPriceX96: sqrtX96(1000n, 10n ** 18n), tokenIsToken0: true };
  // Buy with 1 OKB (= 100 USDC at spot) -> 100,000 tokens at spot.
  const small = computePriceImpactBps({
    side: "buy",
    amountIn: 10n ** 18n,
    quoteOut: 98_900n * 10n ** 18n,
    poolSpot,
    useHop: true,
    hopQuotePerOkb,
  });
  assert.equal(small, 110);
  assert.ok(small !== null && small <= HIGH_PRICE_IMPACT_BPS);

  const large = computePriceImpactBps({
    side: "buy",
    amountIn: 10n ** 18n,
    quoteOut: 90_000n * 10n ** 18n,
    poolSpot,
    useHop: true,
    hopQuotePerOkb,
  });
  assert.equal(large, 1000);
  assert.ok(large !== null && large > HIGH_PRICE_IMPACT_BPS);

  // Exactly 5.00% does not warn; just above does.
  const at5 = computePriceImpactBps({ side: "buy", amountIn: 10n ** 18n, quoteOut: 95_000n * 10n ** 18n, poolSpot, useHop: true, hopQuotePerOkb });
  const above5 = computePriceImpactBps({ side: "buy", amountIn: 10n ** 18n, quoteOut: 94_990n * 10n ** 18n, poolSpot, useHop: true, hopQuotePerOkb });
  assert.equal(at5, 500);
  assert.equal(above5, 501);

  // Same trade valued directly in USDC gives the same impact.
  const direct = computePriceImpactBps({ side: "buy", amountIn: 100n * 10n ** 6n, quoteOut: 90_000n * 10n ** 18n, poolSpot });
  assert.equal(direct, large);
});

test("OKB multi-hop sell price impact converts the OKB output back to quote units", () => {
  const hopQuotePerOkb = 100n * 10n ** 6n; // 1 OKB = 100 USDC
  // Token spot price 0.001 USDC (1000 raw) per whole token, token is token0.
  const poolSpot = { sqrtPriceX96: sqrtX96(1000n, 10n ** 18n), tokenIsToken0: true };
  // Sell 100,000 tokens -> 100 USDC at spot = 1 OKB. Receive 0.92 OKB (= 92 USDC) -> 8% impact.
  const impact = computePriceImpactBps({
    side: "sell",
    amountIn: 100_000n * 10n ** 18n,
    quoteOut: 92n * 10n ** 16n,
    poolSpot,
    useHop: true,
    hopQuotePerOkb,
  });
  // 799 rather than 800: sqrtPriceX96 for 1000/1e18 is floored, a sub-bp difference.
  assert.equal(impact, 799);
  assert.ok(impact !== null && impact > HIGH_PRICE_IMPACT_BPS);

  const small = computePriceImpactBps({
    side: "sell",
    amountIn: 100_000n * 10n ** 18n,
    quoteOut: 985n * 10n ** 15n,
    poolSpot,
    useHop: true,
    hopQuotePerOkb,
  });
  assert.equal(small, 149);
});

test("OKB multi-hop impact stays n/a when the OKB->quote spot rate is unavailable", () => {
  for (const hopQuotePerOkb of [undefined, null, 0n]) {
    assert.equal(
      computePriceImpactBps({ side: "buy", amountIn: 10n ** 18n, quoteOut: 10n ** 18n, poolSpot: { sqrtPriceX96: sqrtX96(1000n, 10n ** 18n), tokenIsToken0: true }, useHop: true, hopQuotePerOkb }),
      null,
    );
  }
});

test("both trade panels pass the hop spot rate into the price impact calculation", () => {
  for (const file of ["components/TokenView.tsx", "components/LaunchApp.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.equal(src.includes("readHopSpotQuotePerOkb("), true, `${file} must read the hop spot rate`);
    assert.equal(src.includes("hopQuotePerOkb,"), true, `${file} must pass hopQuotePerOkb`);
  }
});
