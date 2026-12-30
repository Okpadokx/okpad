/**
 * Top Traders ranking for the Leaderboard.
 *
 * The list was reset on 2026-12-29 while the site was still being tested: trades made before
 * TOP_TRADERS_SINCE do not count, so the list starts empty and only later activity appears.
 * Trades in impersonation (fake OKPad) tokens never count either, and the team's own
 * deployer and keeper wallets are never ranked, whenever they trade.
 *
 * This only affects the Top Traders list. Aggregate volume, fees and revenue are computed
 * elsewhere and keep counting every trade.
 */
import { isHiddenExploreToken } from "./config.ts";
import { isImpersonationToken, type ImpersonationCandidate } from "./impersonation.ts";

/** Unix seconds: 2026-12-30 00:16:40 UTC (2026-12-29 7:16:40 PM ET). Trades before this are not ranked. */
export const TOP_TRADERS_SINCE = 1798589800;

/** Team wallets that are permanently kept off Top Traders (lower case). */
export const TOP_TRADERS_EXCLUDED_WALLETS: ReadonlySet<string> = new Set([
  "0xf9ca8656f11e9f867363fd42a737c6837244ba1a", // deployer, used for live V1.5 tests
  "0xcafee20bdaa14bf896edcece97c63b22f0ecdded", // keeper
]);

export type TopTraderSwap = {
  token: string;
  trader: string;
  okb: bigint;
  timestamp?: number;
};

export type TopTraderRow = { address: string; volume: bigint };

/**
 * Ranks wallets by OKB swap volume, counting only trades at or after `since` in tokens that are
 * neither impersonation tokens nor internal verification tokens, and never ranks the
 * team wallets in TOP_TRADERS_EXCLUDED_WALLETS. A trade whose block time could
 * not be read (missing or 0) is treated as old and left out.
 */
export function rankTopTraders(
  swaps: readonly TopTraderSwap[],
  tokens: readonly ImpersonationCandidate[],
  since: number = TOP_TRADERS_SINCE,
): TopTraderRow[] {
  const excluded = new Set<string>();
  for (const token of tokens) {
    if (isImpersonationToken(token) || isHiddenExploreToken(token.address)) excluded.add(token.address.toLowerCase());
  }
  const totals = new Map<string, bigint>();
  for (const swap of swaps) {
    const at = swap.timestamp ?? 0;
    if (!(at >= since)) continue;
    if (excluded.has(swap.token.toLowerCase())) continue;
    const key = swap.trader.toLowerCase();
    if (TOP_TRADERS_EXCLUDED_WALLETS.has(key)) continue;
    totals.set(key, (totals.get(key) ?? 0n) + swap.okb);
  }
  return [...totals.entries()]
    .map(([address, volume]) => ({ address, volume }))
    .sort((a, b) => (a.volume === b.volume ? 0 : a.volume > b.volume ? -1 : 1));
}
