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
  // Protocol contracts. Swap logs name the recipient, which for sells and routed trades is often
  // the router or locker rather than the wallet that traded, so these are not traders.
  "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca", // Uniswap SwapRouter02 on X Layer
  "0xa4e37db99444dda262e6f3ceb5a075b3ac1bd621", // TaxRouter
  "0x07fb4ce7d8c3cc34c3b048d4122e86a173f8d060", // LpLocker
  "0x029e47a8358a689a7935a9c4ad0ecf54a5b0076a", // FeeRouter
  "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529", // launchpad factory
]);

/**
 * Team live-test tokens (V1.5 site tests, launched by the deployer). Their trades never count in
 * Top Traders. Kept here as well as in HIDDEN_EXPLORE_TOKENS so the ranking does not depend on it.
 */
export const TOP_TRADERS_EXCLUDED_TOKENS: ReadonlySet<string> = new Set([
  "0xacdcc4d2c682b4911f46526618006e9444bee007", // Test A (TSTA)
  "0x9a8bf712ceb556c6c3ac65584fc2cd4d6b85026c", // Test B (TSTB)
  "0xf87c26940d4586cb428b309cad3889073f04fd57", // Test C (TSTC)
  "0x312e716655f55c00b38c32d19da0e68dc368c527", // Test D (TSTD)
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
    const token = swap.token.toLowerCase();
    if (excluded.has(token) || TOP_TRADERS_EXCLUDED_TOKENS.has(token)) continue;
    const key = swap.trader.toLowerCase();
    if (TOP_TRADERS_EXCLUDED_WALLETS.has(key)) continue;
    totals.set(key, (totals.get(key) ?? 0n) + swap.okb);
  }
  return [...totals.entries()]
    .map(([address, volume]) => ({ address, volume }))
    .sort((a, b) => (a.volume === b.volume ? 0 : a.volume > b.volume ? -1 : 1));
}
