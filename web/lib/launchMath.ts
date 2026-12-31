/** Every OKPad coin starts with one billion tokens, all of them in the pool. */
const SUPPLY = 1_000_000_000n * 10n ** 18n;

/**
 * The least a first buy inside a launch may return: 95% of what the pool's formula gives. The pool opens at the
 * chosen market cap in the same transaction, so nobody can trade in between. The 5% covers how Uniswap rounds the
 * opening price (up to 2%) and nothing larger. The page asks for this amount and lib/txGuard.ts checks it.
 */
export function launchMinTokens(buyAmount: bigint, startingMarketCap: bigint): bigint {
  if (buyAmount <= 0n || startingMarketCap <= 0n) return 0n;
  const spent = (buyAmount * 99n) / 100n;
  return (((SUPPLY * spent) / (spent + startingMarketCap)) * 95n) / 100n;
}
