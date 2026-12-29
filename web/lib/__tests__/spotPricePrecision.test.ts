import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computePriceImpactBps, spotOutputFromPoolPrice, HIGH_PRICE_IMPACT_BPS } from "../tradeMath.ts";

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

const E18 = 10n ** 18n;

/**
 * Low-priced USDC pair like the live V15USD pool: about 3 raw USDC (6 decimals) per whole token, which the
 * rounded integer display price stores as 2. Pool fee 1%.
 */
const RAW_USDC_PER_TOKEN_NUM = 3n;
const RAW_USDC_PER_TOKEN_DEN = 1n;

/** Constant-product output with a 1% fee, reserves consistent with the spot price. */
function cpOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 100n): bigint {
  const afterFee = (amountIn * (10_000n - feeBps)) / 10_000n;
  return (afterFee * reserveOut) / (reserveIn + afterFee);
}

// Pool: 1,000,000 USDC (1e12 raw) and tokens priced at 3 raw USDC each -> reserve tokens = 1e12 / 3 * 1e18.
const USDC_RESERVE = 1_000_000n * 10n ** 6n;
const TOKEN_RESERVE = (USDC_RESERVE * RAW_USDC_PER_TOKEN_DEN * E18) / RAW_USDC_PER_TOKEN_NUM;

for (const tokenIsToken0 of [true, false]) {
  // token0: token1/token0 = USDC/token = 3/1e18. token1: token1/token0 = token/USDC = 1e18/3.
  const sqrtPriceX96 = tokenIsToken0
    ? sqrtX96(RAW_USDC_PER_TOKEN_NUM, RAW_USDC_PER_TOKEN_DEN * E18)
    : sqrtX96(RAW_USDC_PER_TOKEN_DEN * E18, RAW_USDC_PER_TOKEN_NUM);
  const poolSpot = { sqrtPriceX96, tokenIsToken0 };
  const order = tokenIsToken0 ? "token is token0" : "token is token1";

  test(`spot output from sqrtPriceX96 follows token ordering and side (${order})`, () => {
    // 300 raw USDC buys ~100 tokens at spot.
    const tokens = spotOutputFromPoolPrice({ side: "buy", amountIn: 300n, sqrtPriceX96, tokenIsToken0 });
    assert.ok(tokens > 99n * E18 && tokens <= 100n * E18 + 10n ** 6n, `buy got ${tokens}`);
    // 100 tokens sell for ~300 raw USDC at spot.
    const usdc = spotOutputFromPoolPrice({ side: "sell", amountIn: 100n * E18, sqrtPriceX96, tokenIsToken0 });
    assert.ok(usdc >= 299n && usdc <= 300n, `sell got ${usdc}`);
    assert.equal(spotOutputFromPoolPrice({ side: "buy", amountIn: 0n, sqrtPriceX96, tokenIsToken0 }), 0n);
    assert.equal(spotOutputFromPoolPrice({ side: "sell", amountIn: 100n, sqrtPriceX96: 0n, tokenIsToken0 }), 0n);
  });

  test(`small direct buys on a low-priced USDC pair read about the 1% pool fee, not ~33% (${order})`, () => {
    for (const usdcIn of [100n, 1000n, 10_000n]) {
      const out = cpOut(usdcIn, USDC_RESERVE, TOKEN_RESERVE);
      const impact = computePriceImpactBps({ side: "buy", amountIn: usdcIn, quoteOut: out, poolSpot });
      assert.ok(impact !== null && impact >= 95 && impact <= 105, `${usdcIn} raw USDC: impact ${impact}`);
      assert.ok(impact !== null && impact <= HIGH_PRICE_IMPACT_BPS);

      // Old method: rounded integer display price of 2 raw USDC per token.
      const roundedSpotOut = (usdcIn * E18) / 2n;
      const oldBps = Number(((roundedSpotOut - out) * 10_000n) / roundedSpotOut);
      assert.ok(oldBps > 3000, `old method should show the rounding bug, got ${oldBps}`);
    }
  });

  test(`small direct sells on a low-priced USDC pair read about the 1% pool fee (${order})`, () => {
    for (const tokens of [1000n, 100_000n]) {
      const amountIn = tokens * E18;
      const out = cpOut(amountIn, TOKEN_RESERVE, USDC_RESERVE);
      const impact = computePriceImpactBps({ side: "sell", amountIn, quoteOut: out, poolSpot });
      assert.ok(impact !== null && impact >= 95 && impact <= 105, `${tokens} tokens: impact ${impact}`);
    }
  });

  test(`larger direct buys show the real price movement plus the pool fee (${order})`, () => {
    // Buy worth ~5% of the USDC reserve: constant-product impact ~5% plus 1% fee.
    const usdcIn = USDC_RESERVE / 20n;
    const out = cpOut(usdcIn, USDC_RESERVE, TOKEN_RESERVE);
    const impact = computePriceImpactBps({ side: "buy", amountIn: usdcIn, quoteOut: out, poolSpot });
    const spotOut = spotOutputFromPoolPrice({ side: "buy", amountIn: usdcIn, sqrtPriceX96, tokenIsToken0 });
    const expected = Number(((spotOut - out) * 10_000n) / spotOut);
    assert.equal(impact, expected);
    assert.ok(impact !== null && impact > 550 && impact < 650, `impact ${impact}`);
    assert.ok(impact !== null && impact > HIGH_PRICE_IMPACT_BPS);
  });

  test(`tax is excluded from price impact on buys and sells (${order})`, () => {
    const usdcIn = 1000n;
    const taxBps = 200;
    const swapIn = usdcIn - (usdcIn * BigInt(taxBps)) / 10_000n;
    const out = cpOut(swapIn, USDC_RESERVE, TOKEN_RESERVE);
    const buy = computePriceImpactBps({ side: "buy", amountIn: usdcIn, quoteOut: out, poolSpot, extraTaxBps: taxBps });
    assert.ok(buy !== null && buy >= 95 && buy <= 105, `taxed buy impact ${buy}`);

    const sellIn = 100_000n * E18;
    const rawOut = cpOut(sellIn, TOKEN_RESERVE, USDC_RESERVE);
    const netOut = rawOut - (rawOut * BigInt(taxBps)) / 10_000n;
    const sell = computePriceImpactBps({ side: "sell", amountIn: sellIn, quoteOut: netOut, poolSpot, extraTaxBps: taxBps });
    assert.ok(sell !== null && sell >= 95 && sell <= 105, `taxed sell impact ${sell}`);
  });

  test(`OKB multi-hop buys and sells on a low-priced USDC pair read near the combined fees (${order})`, () => {
    // 1 OKB = 86.530193 USDC at spot.
    const hopQuotePerOkb = 86_530_193n;
    for (const okb of [10n ** 15n, 10n ** 16n, 10n ** 17n]) {
      const usdcEquiv = (okb * hopQuotePerOkb) / E18;
      // 0.05% fee on the OKB->USDC leg, then 1% on the token pool.
      const usdcToPool = (usdcEquiv * 9995n) / 10_000n;
      const out = cpOut(usdcToPool, USDC_RESERVE, TOKEN_RESERVE);
      const impact = computePriceImpactBps({ side: "buy", amountIn: okb, quoteOut: out, poolSpot, useHop: true, hopQuotePerOkb });
      assert.ok(impact !== null && impact >= 100 && impact <= 115, `hop buy ${okb} wei: impact ${impact}`);
      const direct = computePriceImpactBps({ side: "buy", amountIn: usdcEquiv, quoteOut: cpOut(usdcEquiv, USDC_RESERVE, TOKEN_RESERVE), poolSpot });
      assert.ok(direct !== null && impact !== null && impact - direct <= 10 && impact - direct >= 0, `hop ${impact} vs direct ${direct}`);
    }
    const sellIn = 100_000n * E18;
    const usdcOut = cpOut(sellIn, TOKEN_RESERVE, USDC_RESERVE);
    const okbOut = ((usdcOut * 9995n) / 10_000n * E18) / hopQuotePerOkb;
    const sell = computePriceImpactBps({ side: "sell", amountIn: sellIn, quoteOut: okbOut, poolSpot, useHop: true, hopQuotePerOkb });
    assert.ok(sell !== null && sell >= 100 && sell <= 120, `hop sell impact ${sell}`);
  });
}

test("price impact is n/a when the pool spot price is unavailable", () => {
  for (const poolSpot of [undefined, null, { sqrtPriceX96: 0n, tokenIsToken0: true }]) {
    assert.equal(computePriceImpactBps({ side: "buy", amountIn: 1000n, quoteOut: 10n ** 18n, poolSpot }), null);
  }
});

test("both trade panels read the pool sqrtPriceX96 and pass it into the price impact calculation", () => {
  for (const file of ["components/TokenView.tsx", "components/LaunchApp.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.equal(src.includes("readPoolSpotPrice("), true, `${file} must read the pool spot price`);
    assert.equal(/\n\s+poolSpot,\n/.test(src), true, `${file} must pass poolSpot`);
    assert.equal(src.includes("spotPrice: token.price"), false, `${file} must not use the rounded display price`);
  }
});
