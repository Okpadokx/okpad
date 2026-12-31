/** Plan one transaction per distinct pool with a positive claimable balance. */
export function planDividendClaims<T extends { pool: string; amount: bigint }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const pool = row.pool.toLowerCase();
    if (row.amount <= 0n || seen.has(pool)) return false;
    seen.add(pool);
    return true;
  });
}

/** Keep a valid claim available even when the token balance read failed. */
export function dividendWalletAmounts(amount: unknown, balance: unknown): { amount: bigint; balance: bigint | null } | null {
  if (typeof amount !== "bigint") return null;
  const held = typeof balance === "bigint" ? balance : null;
  return amount > 0n || (held !== null && held > 0n) ? { amount, balance: held } : null;
}
