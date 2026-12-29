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

/**
 * Computes pool price impact in basis points using spotPrice (quote smallest-units per 1 whole token).
 * Accounts for buy/sell tax so tax itself is not misreported as price impact.
 * Returns null for multi-hop OKB routes where amountIn is in OKB while spotPrice is in another quote asset.
 */
export function computePriceImpactBps(opts: {
  side: "buy" | "sell";
  amountIn: bigint;
  quoteOut: bigint;
  spotPrice: bigint;
  tokenDecimals?: number;
  extraTaxBps?: number;
  useHop?: boolean;
}): number | null {
  if (opts.useHop) return null;
  if (opts.spotPrice <= 0n || opts.quoteOut <= 0n || opts.amountIn <= 0n) return null;
  const tokenScale = 10n ** BigInt(opts.tokenDecimals ?? 18);
  const taxBps = opts.extraTaxBps ?? 0;

  let expectedAtSpot = 0n;
  if (opts.side === "buy") {
    const { swapIn } = applyBuyTaxToInput(opts.amountIn, taxBps);
    if (swapIn <= 0n) return null;
    expectedAtSpot = (swapIn * tokenScale) / opts.spotPrice;
  } else {
    const spotRawOut = (opts.amountIn * opts.spotPrice) / tokenScale;
    expectedAtSpot = applySellTaxToOutput(spotRawOut, taxBps).netOut;
  }

  if (expectedAtSpot <= 0n) return null;
  const diff = expectedAtSpot > opts.quoteOut ? expectedAtSpot - opts.quoteOut : 0n;
  const bps = Number((diff * BPS_DENOMINATOR) / expectedAtSpot);
  return Number.isFinite(bps) ? bps : null;
}
