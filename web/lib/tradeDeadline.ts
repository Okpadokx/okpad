/**
 * Time limit for swaps through Uniswap's router. Without one, a trade that sits unconfirmed can still go through
 * hours later. The limit is measured on X Layer's own clock, because a phone's clock can be wrong.
 * Trades through the TaxRouter have none: that contract takes no time limit.
 */
export const TRADE_LIFETIME_SECONDS = 10 * 60;
/** What the guard accepts: enough left to confirm in the wallet, and never an open end. */
export const MIN_TRADE_LIFETIME_SECONDS = 2 * 60;
export const MAX_TRADE_LIFETIME_SECONDS = 15 * 60;

type BlockReader = { getBlock: () => Promise<{ timestamp: bigint }> };

/** The time of X Layer's latest block, in seconds. */
export async function readChainTime(client: BlockReader): Promise<bigint> {
  const { timestamp } = await client.getBlock();
  if (typeof timestamp !== "bigint" || timestamp <= 0n) throw new Error("X Layer's time could not be read");
  return timestamp;
}

export function deadlineFrom(chainTime: bigint): bigint {
  return chainTime + BigInt(TRADE_LIFETIME_SECONDS);
}
