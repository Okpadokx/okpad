import { aboutUsd, formatPoolQuoteLiquidity, formatUsdVolume } from "./format.ts";
import type { TokenRow } from "./rpc.ts";

export type PoolReserves = {
  /** Both sides at the current price, in dollars. Empty when no dollar price is known. */
  total: string;
  /** The pair asset in the pool, with its dollar value. This is what sellers can actually be paid with. */
  quote: string;
  /** Unsold tokens in the pool, as a compact count and share of supply. */
  tokens: string;
};

function compactCount(units: number): string {
  if (units >= 1e9) return trim(units / 1e9) + "B";
  if (units >= 1e6) return trim(units / 1e6) + "M";
  if (units >= 1e3) return trim(units / 1e3) + "K";
  return units >= 1 ? String(Math.floor(units)) : units > 0 ? "<1" : "0";
}

function trim(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * What the pool holds, split into its two sides. Most of a new pool is the token itself, so the total
 * is never shown without the pair asset next to it. Null when either balance was not read.
 */
export function poolReserves(
  token: Pick<TokenRow, "poolQuoteBalance" | "poolTokenBalance" | "quoteDecimals" | "quoteSymbol" | "quoteUsd" | "tokenDecimals" | "totalSupply" | "priceUsd" | "symbol"> & { quote?: string },
): PoolReserves | null {
  if (token.poolQuoteBalance === undefined || token.poolTokenBalance === undefined) return null;
  const quote = formatPoolQuoteLiquidity(token.poolQuoteBalance, token.quoteDecimals, token.quoteSymbol, token.quoteUsd);
  const tokenUnits = Number(token.poolTokenBalance) / 10 ** token.tokenDecimals;
  const quoteUnits = Number(token.poolQuoteBalance) / 10 ** token.quoteDecimals;
  const usd = token.quoteUsd > 0 && token.priceUsd > 0 ? quoteUnits * token.quoteUsd + tokenUnits * token.priceUsd : 0;
  const share = token.totalSupply > 0n ? Number((token.poolTokenBalance * 1000n) / token.totalSupply) / 10 : 0;
  return {
    total: usd > 0 ? aboutUsd(token) + formatUsdVolume(usd) : "",
    quote: quote.usd ? `${quote.value} (${aboutUsd(token)}${quote.usd})` : quote.value,
    tokens: `${compactCount(tokenUnits)} ${token.symbol} (${share}% of supply)`,
  };
}
