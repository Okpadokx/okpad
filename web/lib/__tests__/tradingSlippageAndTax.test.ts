import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyBuyTaxToInput,
  applySellTaxToOutput,
  computeMinAmountOut,
  computePriceImpactBps,
  HIGH_PRICE_IMPACT_BPS,
  isTaxedHopBlocked,
  parseSlippageBps,
  taxedHopBlockedMessage,
} from "../tradeMath.ts";

/**
 * Deterministic constant-product pool model with 1% (100 bps) Uniswap V3 pool fee,
 * used to verify that quoteTrade + computeMinAmountOut matches TaxRouter.sol
 * across 0-5% tax, buys & sells, OKB (18d) and non-OKB (USDC 6d, xBTC 8d) at 0.5% slippage.
 */
function simPoolOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  const afterPoolFee = (amountIn * 9900n) / 10_000n;
  return (afterPoolFee * reserveOut) / (reserveIn + afterPoolFee);
}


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

test("Bug 1: tax-aware slippage succeeds across 0-5% tax, buys & sells, OKB and non-OKB pairs at 0.5% slippage", () => {
  const slippageBps = 50; // 0.5%
  const taxRates = [0, 100, 200, 300, 400, 500]; // 0%..5%
  const pairs = [
    { name: "OKB (18d)", quoteReserve: 100n * 10n ** 18n, tokenReserve: 1_000_000_000n * 10n ** 18n, buyIn: 1n * 10n ** 18n, sellIn: 5_000_000n * 10n ** 18n },
    { name: "USDC (6d)", quoteReserve: 50_000n * 10n ** 6n, tokenReserve: 1_000_000_000n * 10n ** 18n, buyIn: 250n * 10n ** 6n, sellIn: 5_000_000n * 10n ** 18n },
    { name: "xBTC (8d)", quoteReserve: 1n * 10n ** 8n, tokenReserve: 1_000_000_000n * 10n ** 18n, buyIn: 500_000n, sellIn: 5_000_000n * 10n ** 18n },
  ];

  for (const pair of pairs) {
    for (const taxBps of taxRates) {
      // BUY: TaxRouter takes tax from quoteIn BEFORE swapRouter.exactInputSingle
      const { swapIn: buySwapIn, tax: buyTax } = applyBuyTaxToInput(pair.buyIn, taxBps);
      assert.equal(buyTax, (pair.buyIn * BigInt(taxBps)) / 10_000n);
      const actualBuyOut = simPoolOut(buySwapIn, pair.quoteReserve, pair.tokenReserve);
      const buyMinOut = computeMinAmountOut(actualBuyOut, slippageBps);
      assert.ok(buyMinOut <= actualBuyOut, `BUY ${pair.name} tax=${taxBps}bps: minOut must not exceed actualOut`);
      assert.ok(buyMinOut > 0n);

      // Confirm old buggy untaxed quote would revert whenever taxBps > slippageBps (1%..5% at 0.5% slippage)
      if (taxBps > slippageBps) {
        const buggyUntaxedBuyOut = simPoolOut(pair.buyIn, pair.quoteReserve, pair.tokenReserve);
        const buggyBuyMinOut = (buggyUntaxedBuyOut * BigInt(10_000 - slippageBps)) / 10_000n;
        assert.ok(buggyBuyMinOut > actualBuyOut, `BUY ${pair.name} tax=${taxBps}bps: old untaxed minOut should revert`);
      }

      // SELL: TaxRouter swaps full tokenIn, then takes tax from rawOut
      const rawSellOut = simPoolOut(pair.sellIn, pair.tokenReserve, pair.quoteReserve);
      const { netOut: actualSellOut, tax: sellTax } = applySellTaxToOutput(rawSellOut, taxBps);
      assert.equal(sellTax, (rawSellOut * BigInt(taxBps)) / 10_000n);
      const sellMinOut = computeMinAmountOut(actualSellOut, slippageBps);
      assert.ok(sellMinOut <= actualSellOut, `SELL ${pair.name} tax=${taxBps}bps: minOut must not exceed actualOut`);
      assert.ok(sellMinOut > 0n);

      if (taxBps > slippageBps) {
        const buggySellMinOut = (rawSellOut * BigInt(10_000 - slippageBps)) / 10_000n;
        assert.ok(buggySellMinOut > actualSellOut, `SELL ${pair.name} tax=${taxBps}bps: old untaxed minOut should revert`);
      }
    }
  }
});

test("Bug 2: zero or tiny quote never falls back to 1n and throws clear error", () => {
  assert.throws(() => computeMinAmountOut(0n, 100), /Live quote unavailable/);
  assert.throws(() => computeMinAmountOut(-1n, 100), /Live quote unavailable/);
  assert.throws(() => computeMinAmountOut(1n, 5000), /too small/);

  const tradeSrc = readFileSync(new URL("../trade.ts", import.meta.url), "utf8");
  assert.equal(tradeSrc.includes("opts.minOut > 0n ? opts.minOut : 1n"), false, "1n fallback must be removed from trade.ts");
  assert.equal(tradeSrc.includes("if (opts.minOut <= 0n)"), true, "executeTrade must reject minOut <= 0n");

  for (const file of ["components/TokenView.tsx", "components/LaunchApp.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.equal(src.includes("}).catch(() => 0n);"), false, `${file} must not swallow liveQuote error to 0n`);
    assert.equal(src.includes("computeMinAmountOut(liveQuote, slipBps)"), true, `${file} must use computeMinAmountOut`);
  }
});

test("Bug 3: taxed non-OKB pairs block OKB multi-hop route so TaxRouter cannot be bypassed", () => {
  assert.equal(isTaxedHopBlocked({ extraTaxBps: 200, hasTaxRouter: true, payWithOkb: true, quoteIsOkb: false }), true);
  assert.equal(isTaxedHopBlocked({ extraTaxBps: 200, hasTaxRouter: true, payWithOkb: false, quoteIsOkb: false }), false);
  assert.equal(isTaxedHopBlocked({ extraTaxBps: 0, hasTaxRouter: true, payWithOkb: true, quoteIsOkb: false }), false);
  assert.equal(isTaxedHopBlocked({ extraTaxBps: 200, hasTaxRouter: true, payWithOkb: true, quoteIsOkb: true }), false);
  assert.match(taxedHopBlockedMessage("USDC", 300), /USDC.*3% launch tax/);

  const tradeSrc = readFileSync(new URL("../trade.ts", import.meta.url), "utf8");
  assert.equal(tradeSrc.includes("if (taxed && !useHop)"), false, "old bypass branch must not exist");
  assert.equal(tradeSrc.includes("isTaxedHopBlocked("), true);

  for (const file of ["components/TokenView.tsx", "components/LaunchApp.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.equal(src.includes("disabled={hopDisabledForTax}"), true, `${file} must disable Pay with OKB for taxed non-OKB`);
    assert.equal(src.includes("taxed-hop-note"), true, `${file} must show taxed hop explanation`);
  }
});

test("Bug 4: custom slippage bounds and >5% price impact warning", () => {
  assert.equal(parseSlippageBps("0.01"), 1);
  assert.equal(parseSlippageBps("0.5"), 50);
  assert.equal(parseSlippageBps("1"), 100);
  assert.equal(parseSlippageBps("2.75"), 275);
  assert.equal(parseSlippageBps("50"), 5000);
  assert.equal(parseSlippageBps("0"), null);
  assert.equal(parseSlippageBps("-1"), null);
  assert.equal(parseSlippageBps("50.01"), null);
  assert.equal(parseSlippageBps("abc"), null);
  assert.equal(parseSlippageBps(""), null);

  // Spot price: 1 OKB per 1,000,000 tokens -> 1e12 quote wei per 1e18 token wei
  // Pool spot price from slot0: token is token0, raw quote/token = 1e12 / 1e18.
  const poolSpot = { sqrtPriceX96: sqrtX96(10n ** 12n, 10n ** 18n), tokenIsToken0: true };
  // 2% tax buy of 1 OKB -> 0.98 OKB enters pool -> spotOut = 980,000 tokens
  // If pool returns 970,200 tokens (1% pool fee, ~0% slippage), price impact is 100 bps (1.00%), NOT 3%
  const lowImpact = computePriceImpactBps({
    side: "buy",
    amountIn: 10n ** 18n,
    quoteOut: 970_200n * 10n ** 18n,
    poolSpot,
    extraTaxBps: 200,
    useHop: false,
  });
  assert.equal(lowImpact, 100);
  assert.ok(lowImpact !== null && lowImpact <= HIGH_PRICE_IMPACT_BPS);

  // Large trade moving pool by 8% -> 800 bps > 500 bps warning threshold
  const highImpact = computePriceImpactBps({
    side: "buy",
    amountIn: 10n ** 18n,
    quoteOut: 901_600n * 10n ** 18n,
    poolSpot,
    extraTaxBps: 200,
    useHop: false,
  });
  assert.equal(highImpact, 800);
  assert.ok(highImpact !== null && highImpact > HIGH_PRICE_IMPACT_BPS);

  // Non-18d quote (USDC 6d): spotPrice = 1000 (0.001 USDC per whole token)
  // Sell 10,000 tokens with 5% tax -> spotRawOut = 10_000_000 (10 USDC), spotNetOut = 9_500_000
  // Actual netOut = 8_550_000 -> 10% impact (1000 bps)
  const usdcSellImpact = computePriceImpactBps({
    side: "sell",
    amountIn: 10_000n * 10n ** 18n,
    quoteOut: 8_550_000n,
    poolSpot: { sqrtPriceX96: sqrtX96(1000n, 10n ** 18n), tokenIsToken0: true },
    extraTaxBps: 500,
    useHop: false,
  });
  assert.equal(usdcSellImpact, 1000);

  // Hop route returns null so mismatched OKB/USDC units aren't miscalculated
  assert.equal(
    computePriceImpactBps({
      side: "buy",
      amountIn: 10n ** 18n,
      quoteOut: 900_000n * 10n ** 18n,
      poolSpot: { sqrtPriceX96: sqrtX96(1000n, 10n ** 18n), tokenIsToken0: true },
      useHop: true,
    }),
    null,
  );

  for (const file of ["components/TokenView.tsx", "components/LaunchApp.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.equal(src.includes("custom-slippage-input"), true, `${file} must render custom slippage input`);
    assert.equal(src.includes("price-impact-warning"), true, `${file} must render >5% price impact warning`);
    assert.equal(src.includes("HIGH_PRICE_IMPACT_BPS"), true);
  }
});
