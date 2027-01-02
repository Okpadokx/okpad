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

const inFlightClaims = new Map<string, Promise<void>>();

/** Share a pending claim across page instances so it cannot be submitted twice. */
export function singleDividendClaim(key: string, run: () => Promise<void>): Promise<void> {
  const normalized = key.toLowerCase();
  const pending = inFlightClaims.get(normalized);
  if (pending) return pending;
  const task: Promise<void> = Promise.resolve().then(run).finally(() => {
    if (inFlightClaims.get(normalized) === task) inFlightClaims.delete(normalized);
  });
  inFlightClaims.set(normalized, task);
  return task;
}

/** Ignore results from a wallet or network that is no longer selected. */
export function matchesDividendScope(
  result: { account?: string; chainKey?: string; rows: readonly unknown[]; pools?: readonly unknown[] },
  account: string | null,
  chainKey: string,
): boolean {
  if (!result.account && !result.chainKey) return result.rows.length === 0 && !result.pools?.length;
  return Boolean(account && result.account?.toLowerCase() === account.toLowerCase() && result.chainKey === chainKey);
}
