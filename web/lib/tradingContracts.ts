import { BURN_MAP_ADDRESS } from "./burnMapConfig";
import { CHAINS } from "./chains";
import { ALL_SUITES } from "./suites";

const CONTRACTS = new Set(
  [CHAINS.mainnet.swapRouter02, CHAINS.mainnet.positionManager, BURN_MAP_ADDRESS, ...ALL_SUITES.flatMap((s) => [s.factory, s.feeRouter, s.lpLocker, s.taxRouter])]
    .filter((a): a is `0x${string}` => Boolean(a))
    .map((a) => a.toLowerCase()),
);

/** A pool names the contract that swapped, which for a sale is the router and not the person selling. */
export function isTradingContract(address: string): boolean {
  return CONTRACTS.has(address.toLowerCase());
}
