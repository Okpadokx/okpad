import type { RateState } from "./checks.js";

export type PendingClaim = {
  token: string;
  xUserId: string;
  postId: string;
  name: string;
  symbol: string;
  wallet: string | null;
  paidWei: string;
};

export type XLaunchStore = {
  seenPosts: string[];
  rates: Record<string, RateState>;
  spendDay: string;
  spentWei: string;
  claims: PendingClaim[];
};

export function emptyStore(): XLaunchStore {
  return { seenPosts: [], rates: {}, spendDay: "", spentWei: "0", claims: [] };
}

export function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
