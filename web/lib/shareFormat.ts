/**
 * Formats a share of supply given in basis points (10,000 = 100%) as a percentage.
 * Shares above zero but below 0.01% are shown as "<0.01%".
 */
export function formatShareBps(bpsValue: number): string {
  const pct = bpsValue / 100;
  if (pct > 0 && pct < 0.01) return "<0.01%";
  return pct.toFixed(2) + "%";
}
