/**
 * LP fee collection through LpLocker.
 *
 * LpLocker.collectFeesForToken(token) is permissionless. It collects the locked
 * position's accrued 1% swap fees, swaps token-side fees to the quote under the
 * on-chain TWAP floor, and routes the proceeds through FeeRouter (10% treasury,
 * 20% buyback, 70% to the token's feeRecipient, i.e. the dividend distributor).
 * "NothingToCollect" means there were no fees; it is treated as a skip.
 */
import type { Address } from "viem";
import { encodeCall } from "./chain.js";
import { lpLockerAbi } from "./abis.js";
import type { DividendToken } from "./enumerate.js";
import type { PlannedCall } from "./adapters.js";

export function collectCall(lpLocker: Address, t: DividendToken): PlannedCall {
  return {
    kind: "collect",
    label: `collectFeesForToken ${t.symbol} ${t.token}`,
    to: lpLocker,
    data: encodeCall(lpLockerAbi, "collectFeesForToken", [t.token]),
    token: t.token,
    benignReverts: ["NothingToCollect"],
  };
}
