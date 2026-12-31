/**
 * Which coins pay the people who hold them, worked out without asking the network.
 *
 * At launch the factory accepts one kind of payout pool: the one HolderDividendFactory makes for that coin, at an
 * address that follows from the coin's own address (CREATE2). It makes that pool in the same transaction and names it
 * as the fee recipient for good. So a coin pays its holders exactly when its fee recipient is that address. V1.5 and
 * V1.6 work the same way. The transaction guard still asks the chain before anything is signed.
 */
import { getContractAddress, padHex, type Address, type Hex } from "viem";
import { findSuite } from "./suites.ts";

type Coin = { address: string; feeRecipient: string; factory?: string | null };

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const known = new Map<string, Address>();

/** Address of the payout pool that this HolderDividendFactory makes for a coin. */
export function payoutPoolAddress(dividendFactory: Address, coin: Address): Address {
  const key = (dividendFactory + coin).toLowerCase();
  let pool = known.get(key);
  if (!pool) {
    // The factory's first and only own contract is the template that every pool is a minimal copy of.
    const template = getContractAddress({ from: dividendFactory, nonce: 1n });
    const bytecode = `0x3d602d80600a3d3981f3363d3d373d3d3d363d73${template.slice(2)}5af43d82803e903d91602b57fd5bf3` as Hex;
    pool = getContractAddress({ opcode: "CREATE2", from: dividendFactory, salt: padHex(coin.toLowerCase() as Hex, { size: 32 }), bytecode });
    known.set(key, pool);
  }
  return pool;
}

/** The coin's payout pool, or null when its fees go to a wallet. */
export function payoutPoolOf(coin: Coin): Address | null {
  const factory = findSuite(coin.factory)?.dividendFactory ?? "";
  if (!IS_ADDRESS.test(factory) || !IS_ADDRESS.test(coin.address) || !IS_ADDRESS.test(coin.feeRecipient)) return null;
  const pool = payoutPoolAddress(factory as Address, coin.address as Address);
  return pool.toLowerCase() === coin.feeRecipient.toLowerCase() ? pool : null;
}

export const paysHolders = (coin: Coin): boolean => payoutPoolOf(coin) !== null;

/** Lower-case addresses of the coins in a list that pay their holders. */
export function payingAddresses(coins: readonly Coin[]): Set<string> {
  return new Set(coins.filter(paysHolders).map((coin) => coin.address.toLowerCase()));
}
