/** Amounts shown on the Earn, Burn and profile pages. No network access here. */
import { BPS_DENOMINATOR, CREATOR_BPS, ZERO_ADDRESS } from "./config.ts";
import { QUOTE_ASSETS } from "./quotes.ts";

export type AssetAmount = { symbol: string; decimals: number; amount: bigint };

/** The creator's part of fees that are still in the pool. */
export function creatorShareOf(amount: bigint): bigint {
  return (amount * BigInt(CREATOR_BPS)) / BigInt(BPS_DENOMINATOR);
}

/** Dollar price of a pair asset, or null when none is known. Prices are keyed by quote asset id. */
export function priceOfSymbol(symbol: string, prices: Readonly<Record<string, number>>): number | null {
  const id = QUOTE_ASSETS.find((q) => q.symbol === symbol)?.id ?? symbol;
  const price = prices[id];
  return typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null;
}

export function usdOf(row: AssetAmount, prices: Readonly<Record<string, number>>): number | null {
  const price = priceOfSymbol(row.symbol, prices);
  return price === null ? null : (Number(row.amount) / 10 ** row.decimals) * price;
}

/** Dollar total, or null when any part has no price: a partial total would read as the whole. */
export function totalUsd(rows: readonly AssetAmount[], prices: Readonly<Record<string, number>>): number | null {
  let sum = 0;
  for (const row of rows) {
    const usd = usdOf(row, prices);
    if (usd === null) return null;
    sum += usd;
  }
  return sum;
}

/** Adds up amounts of the same asset. Assets with nothing in them are left out. */
export function sumByAsset(rows: readonly AssetAmount[]): AssetAmount[] {
  const totals = new Map<string, AssetAmount>();
  for (const row of rows) {
    if (row.amount <= 0n) continue;
    const known = totals.get(row.symbol);
    if (known) known.amount += row.amount;
    else totals.set(row.symbol, { ...row });
  }
  return [...totals.values()];
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/**
 * Dividend pool of a token, or null when its fees do not go to holders. The pool must be the token's
 * fee recipient: either the one its factory made, or a contract that names this token as its own.
 */
export function dividendPoolFor(
  token: { address: string; feeRecipient: `0x${string}` },
  factoryPool: string | null,
  recipientLaunchToken: string | null,
): `0x${string}` | null {
  if (same(recipientLaunchToken, token.address)) return token.feeRecipient;
  return !same(factoryPool, ZERO_ADDRESS) && same(factoryPool, token.feeRecipient) ? token.feeRecipient : null;
}

export type BuybackStage = "unknown" | "waiting" | "chosen" | "running";

/** waiting: no official token yet. chosen: set but not locked. running: locked, so buybacks are automatic. */
export function buybackStage(router: { mainToken: string; mainTokenLocked: boolean } | null): BuybackStage {
  if (!router) return "unknown";
  if (!router.mainToken || same(router.mainToken, ZERO_ADDRESS)) return "waiting";
  return router.mainTokenLocked ? "running" : "chosen";
}

/** Dollar value of a wallet's tokens. Null when none of them has a price. */
export function holdingsUsd(rows: readonly { balance: bigint; token: { priceUsd: number; tokenDecimals: number } }[]): number | null {
  const priced = rows.filter((row) => row.token.priceUsd > 0);
  if (priced.length === 0) return null;
  return priced.reduce((sum, row) => sum + (Number(row.balance) / 10 ** row.token.tokenDecimals) * row.token.priceUsd, 0);
}
