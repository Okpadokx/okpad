/**
 * Prices and market caps are stored as quote smallest-units times this scale, so a low price on a
 * 6, 8 or 9 decimal quote pair (USDC, xBTC, xSOL) keeps its fractional quote units.
 * Rows saved before the scale existed carry no pricePrecision and are read with their old units.
 */
export const PRICE_SCALE_DECIMALS = 18;
export const PRICE_SCALE = 10n ** BigInt(PRICE_SCALE_DECIMALS);

/** Extra decimal places a price carries beyond the quote decimals. 0 for rows saved before the scale existed. */
export function pricePrecisionOf(token: { pricePrecision?: number }): number {
  const value = Number(token.pricePrecision ?? 0);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** Decimal places to divide a stored price or market cap by, for this row's quote and scale. */
export function quotePriceDecimals(token: { quoteDecimals: number; pricePrecision?: number }): number {
  const extra = Number(token.pricePrecision ?? 0);
  return token.quoteDecimals + (Number.isInteger(extra) && extra > 0 ? extra : 0);
}

/**
 * A price worked out from a swap (priceFromSwap), in the 18-decimal units the fallback chart draws.
 * The chart divides by 1e18, so the result is the human quote price times 1e18.
 */
export function chartPriceFromSwap(price: bigint, quoteDecimals: number): bigint {
  const decimals = Number.isInteger(quoteDecimals) && quoteDecimals >= 0 ? quoteDecimals : 18;
  return price / 10n ** BigInt(decimals);
}
