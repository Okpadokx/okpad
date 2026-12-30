import type { QuoteAsset } from "./quotes.ts";
type Address = `0x${string}`;

export const BPS_DENOMINATOR = 10_000n;
export const MIN_SLIPPAGE_PCT = 0.01;
export const MAX_SLIPPAGE_PCT = 50;
export const HIGH_PRICE_IMPACT_BPS = 500; // 5.00%

export function parseSlippageBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const pct = Number(trimmed);
  if (!Number.isFinite(pct) || pct < MIN_SLIPPAGE_PCT || pct > MAX_SLIPPAGE_PCT) {
    return null;
  }
  const bps = Math.round(pct * 100);
  if (bps < 1 || bps > 5000) return null;
  return bps;
}

/**
 * Matches TaxRouter.buyWithOkb / TaxRouter.buyWithQuote:
 *   tax = (quoteIn * taxBps) / 10_000
 *   swapIn = quoteIn - tax
 * Tax is taken from quoteIn BEFORE the Uniswap V3 swap.
 */
export function applyBuyTaxToInput(amountIn: bigint, extraTaxBps: number): { swapIn: bigint; tax: bigint } {
  if (amountIn <= 0n || extraTaxBps <= 0) {
    return { swapIn: amountIn > 0n ? amountIn : 0n, tax: 0n };
  }
  const tax = (amountIn * BigInt(extraTaxBps)) / BPS_DENOMINATOR;
  return { swapIn: amountIn - tax, tax };
}

/**
 * Matches TaxRouter.sellForQuote:
 *   tax = (rawOut * taxBps) / 10_000
 *   quoteOut = rawOut - tax
 * Tax is taken from rawOut AFTER the Uniswap V3 swap.
 */
export function applySellTaxToOutput(rawOut: bigint, extraTaxBps: number): { netOut: bigint; tax: bigint } {
  if (rawOut <= 0n || extraTaxBps <= 0) {
    return { netOut: rawOut > 0n ? rawOut : 0n, tax: 0n };
  }
  const tax = (rawOut * BigInt(extraTaxBps)) / BPS_DENOMINATOR;
  return { netOut: rawOut - tax, tax };
}

/**
 * Computes minimum acceptable output after slippage from a real, positive after-tax quote.
 * Never falls back to 1n — throws if quote is missing or slippage is out of bounds.
 */
export function computeMinAmountOut(expectedAfterTaxOut: bigint, slippageBps: number): bigint {
  if (expectedAfterTaxOut <= 0n) {
    throw new Error("Live quote unavailable. Cannot submit trade without slippage protection.");
  }
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 5000) {
    throw new Error(`Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`);
  }
  const minOut = (expectedAfterTaxOut * BigInt(10_000 - slippageBps)) / BPS_DENOMINATOR;
  if (minOut <= 0n) {
    throw new Error("Quote output is too small for the selected slippage.");
  }
  return minOut;
}

/**
 * TaxRouter only supports direct quote <-> token swaps (buyWithOkb, buyWithQuote, sellForQuote).
 * Multi-hop OKB routes for non-OKB pairs would bypass TaxRouter, so they are blocked for taxed tokens.
 */
export function isTaxedHopBlocked(opts: {
  extraTaxBps: number;
  hasTaxRouter: boolean;
  payWithOkb: boolean;
  quoteIsOkb: boolean;
}): boolean {
  return opts.extraTaxBps > 0 && opts.hasTaxRouter && opts.payWithOkb && !opts.quoteIsOkb;
}

export function taxedHopBlockedMessage(quoteSymbol: string, extraTaxBps: number): string {
  const pct = extraTaxBps / 100;
  return `Taxed ${quoteSymbol} pairs must be traded in ${quoteSymbol} so the ${pct}% launch tax applies.`;
}

const WOKB_FOR_HOPS: Address = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
/**
 * Pools between WOKB and `quote` on the OKB multi-hop route, in WOKB -> quote order.
 * Mirrors hopPath: USDC/USDG/USDT0 use WOKB -(500)-> quote; other quotes use
 * WOKB -(hop.feeIn)-> hop.token -(hop.feeOut)-> quote.
 */
export function hopConversionLegs(asset: QuoteAsset | undefined): { tokenIn: Address; tokenOut: Address; fee: number }[] | null {
  if (!asset || asset.kind === "okb") return null;
  if (asset.kind === "usdc") return [{ tokenIn: WOKB_FOR_HOPS, tokenOut: asset.address, fee: 500 }];
  if (!asset.hop) return null;
  const legs = [{ tokenIn: WOKB_FOR_HOPS, tokenOut: asset.hop.token, fee: asset.hop.feeIn }];
  if (asset.hop.token.toLowerCase() !== asset.address.toLowerCase()) {
    legs.push({ tokenIn: asset.hop.token, tokenOut: asset.address, fee: asset.hop.feeOut });
  }
  return legs;
}

export const ONE_OKB = 10n ** 18n;

/**
 * Converts an amount through one Uniswap V3 pool at its current spot price (slot0 sqrtPriceX96), before fees.
 * sqrtPriceX96 encodes sqrt(token1/token0) in raw units, so no decimal adjustment is needed.
 */
export function spotConvertThroughPool(amountIn: bigint, sqrtPriceX96: bigint, tokenInIsToken0: boolean): bigint {
  if (amountIn <= 0n || sqrtPriceX96 <= 0n) return 0n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const q192 = 2n ** 192n;
  return tokenInIsToken0 ? (amountIn * priceX192) / q192 : (amountIn * q192) / priceX192;
}

/**
 * Spot rate of the OKB conversion leg(s) of a multi-hop route: quote smallest-units per 1 OKB (1e18 wei),
 * before fees. `legs` are the pools between WOKB and the quote asset, in WOKB -> quote order.
 */
export function hopSpotQuotePerOkb(
  legs: { sqrtPriceX96: bigint; tokenInIsToken0: boolean }[],
): bigint | null {
  if (legs.length === 0) return null;
  let amount = ONE_OKB;
  for (const leg of legs) {
    amount = spotConvertThroughPool(amount, leg.sqrtPriceX96, leg.tokenInIsToken0);
    if (amount <= 0n) return null;
  }
  return amount;
}

export type PoolSpot = { sqrtPriceX96: bigint; tokenIsToken0: boolean };

const Q192 = 2n ** 192n;

/**
 * Output at the token pool's current spot price, from slot0 sqrtPriceX96, in raw units and before fees.
 * sqrtPriceX96 encodes sqrt(token1/token0) in raw units, so token ordering decides the direction and no
 * decimal scaling is applied (amounts are already in smallest units).
 *   buy:  quote in  -> token out
 *   sell: token in  -> quote out
 */
export function spotOutputFromPoolPrice(opts: {
  side: "buy" | "sell";
  amountIn: bigint;
  sqrtPriceX96: bigint;
  tokenIsToken0: boolean;
}): bigint {
  const { amountIn, sqrtPriceX96 } = opts;
  if (amountIn <= 0n || sqrtPriceX96 <= 0n) return 0n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  // Input is token0 when selling a token0 token, or when buying a token1 token (input is the quote = token0).
  const inputIsToken0 = opts.side === "sell" ? opts.tokenIsToken0 : !opts.tokenIsToken0;
  return inputIsToken0 ? (amountIn * priceX192) / Q192 : (amountIn * Q192) / priceX192;
}

/**
 * Computes pool price impact in basis points against the token pool's full-precision spot price
 * (slot0 sqrtPriceX96). The rounded integer display price (quote smallest-units per whole token) is not
 * used, because for low-priced tokens it rounds to a small whole number (2 for some USDC pairs) and
 * makes small trades read ~33% impact.
 *
 * The quoted output already has the pool fee(s) taken out, while the spot price is before fees, so the
 * result includes the pool fee (about 1% for the 1% launch pools, plus the OKB <-> quote leg fees on the
 * hop route) on top of the price movement. Tax is removed from both sides so it is not counted as impact.
 * Returns null when the pool price is unavailable.
 *
 * Multi-hop OKB routes (useHop): amountIn (buy) or quoteOut (sell) is in OKB. Pass hopQuotePerOkb, the spot
 * rate of the OKB <-> quote leg(s) in quote smallest-units per 1 OKB. The OKB side is converted at that
 * spot rate, so the result is the impact against the combined spot price of the whole route. Returns null
 * when that rate is missing.
 */
export function computePriceImpactBps(opts: {
  side: "buy" | "sell";
  amountIn: bigint;
  quoteOut: bigint;
  poolSpot: PoolSpot | null | undefined;
  extraTaxBps?: number;
  useHop?: boolean;
  hopQuotePerOkb?: bigint | null;
}): number | null {
  const spot = opts.poolSpot;
  if (!spot || spot.sqrtPriceX96 <= 0n || opts.quoteOut <= 0n || opts.amountIn <= 0n) return null;
  const taxBps = opts.extraTaxBps ?? 0;
  let amountIn = opts.amountIn;
  let quoteOut = opts.quoteOut;

  if (opts.useHop) {
    const rate = opts.hopQuotePerOkb ?? 0n;
    if (rate <= 0n) return null;
    if (opts.side === "buy") {
      // OKB in -> equivalent quote in at the spot OKB/quote rate.
      amountIn = (opts.amountIn * rate) / ONE_OKB;
    } else {
      // OKB out -> equivalent quote out at the spot OKB/quote rate.
      quoteOut = (opts.quoteOut * rate) / ONE_OKB;
    }
    if (amountIn <= 0n || quoteOut <= 0n) return null;
  }

  let expectedAtSpot = 0n;
  if (opts.side === "buy") {
    const { swapIn } = applyBuyTaxToInput(amountIn, taxBps);
    if (swapIn <= 0n) return null;
    expectedAtSpot = spotOutputFromPoolPrice({
      side: "buy",
      amountIn: swapIn,
      sqrtPriceX96: spot.sqrtPriceX96,
      tokenIsToken0: spot.tokenIsToken0,
    });
  } else {
    const spotRawOut = spotOutputFromPoolPrice({
      side: "sell",
      amountIn,
      sqrtPriceX96: spot.sqrtPriceX96,
      tokenIsToken0: spot.tokenIsToken0,
    });
    expectedAtSpot = applySellTaxToOutput(spotRawOut, taxBps).netOut;
  }

  if (expectedAtSpot <= 0n) return null;
  const diff = expectedAtSpot > quoteOut ? expectedAtSpot - quoteOut : 0n;
  const bps = Number((diff * BPS_DENOMINATOR) / expectedAtSpot);
  return Number.isFinite(bps) ? bps : null;
}
