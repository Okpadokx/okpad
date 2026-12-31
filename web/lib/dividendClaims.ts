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
