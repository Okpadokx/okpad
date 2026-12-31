/**
 * Dollar price of an OKPad coin that other coins are paired with, read from its own pool with OKB or a stablecoin.
 *
 * That pool can be small, so one big trade can move its price for a moment. The price used here is the lower of the
 * price now and the average of the last minutes (30 when the pool remembers that far back). Lifting it therefore
 * takes holding the pool up for the whole window, while a real fall shows at once. With less than $1,000 of OKB or
 * stablecoin in the pool, or no price history, there is no dollar price and amounts are shown in the coin itself.
 */

/** Averages to try, longest first. A 300 slot pool that trades every second still remembers 240 seconds. */
export const PRICE_WINDOWS = [1_800, 600, 240] as const;
export const MIN_POOL_USD = 1_000;

export type PairPoolRead = {
  sqrtPriceX96: bigint;
  /** Average tick over the longest window the pool could answer, or null when it answered none. */
  averageTick: number | null;
  coinIsToken0: boolean;
  /** OKB or stablecoin the pool holds, in smallest units. */
  baseBalance: bigint;
  baseDecimals: number;
};

/** Coins have 18 decimals. Returns 0 when there is no price worth showing. */
export function pairCoinUsd(pool: PairPoolRead, baseUsd: number): number {
  if (!(baseUsd > 0) || pool.sqrtPriceX96 <= 0n || pool.averageTick === null) return 0;
  if ((Number(pool.baseBalance) / 10 ** pool.baseDecimals) * baseUsd < MIN_POOL_USD) return 0;
  const units = 10 ** (18 - pool.baseDecimals);
  const inBase = (token1PerToken0: number) => (pool.coinIsToken0 ? token1PerToken0 : 1 / token1PerToken0) * units;
  const now = inBase((Number(pool.sqrtPriceX96) / 2 ** 96) ** 2);
  const average = inBase(1.0001 ** pool.averageTick);
  const usd = Math.min(now, average) * baseUsd;
  return Number.isFinite(usd) && usd > 0 ? usd : 0;
}

/** Average tick from two readings of the pool's price clock, rounded down as Uniswap does. */
export function averageTick(cumulativeThen: bigint, cumulativeNow: bigint, seconds: number): number {
  return Math.floor(Number(cumulativeNow - cumulativeThen) / seconds);
}
