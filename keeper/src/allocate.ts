/**
 * Pro-rata allocation of a reward amount across holders, with a minimum payout.
 *
 * amount_i = floor(available * balance_i / totalEligible)
 * Holders whose amount is below the minimum are skipped this round; their share
 * and all rounding dust stay in the distributor (carry) for a later round.
 * The sum of payouts never exceeds `available`.
 */
import type { Address } from "viem";
import type { Holder } from "./holders.js";

export interface Payout {
  address: Address;
  amount: bigint;
}

export interface Allocation {
  payouts: Payout[];
  totalEligible: bigint;
  paid: bigint;
  /** Amount left in the distributor after this round (skipped shares + dust). */
  carry: bigint;
  skippedBelowMin: number;
  eligibleHolders: number;
}

export function allocate(holders: Holder[], available: bigint, minPayout: bigint): Allocation {
  const eligible = holders.filter((h) => h.balance > 0n);
  const totalEligible = eligible.reduce((s, h) => s + h.balance, 0n);
  const payouts: Payout[] = [];
  let paid = 0n;
  let skipped = 0;
  if (available > 0n && totalEligible > 0n) {
    for (const h of eligible) {
      const amount = (available * h.balance) / totalEligible;
      if (amount === 0n || amount < minPayout) {
        skipped++;
        continue;
      }
      payouts.push({ address: h.address, amount });
      paid += amount;
    }
  }
  return {
    payouts,
    totalEligible,
    paid,
    carry: available - paid,
    skippedBelowMin: skipped,
    eligibleHolders: eligible.length,
  };
}

export function chunk<T>(items: T[], size: number): T[][] {
  if (!Number.isSafeInteger(size) || size <= 0) throw new RangeError("chunk size must be a positive safe integer");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
