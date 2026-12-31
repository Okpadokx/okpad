/**
 * OKPad coins that new coins can be paired with. This is the one list the whole site uses, and while it is
 * empty nothing about the feature shows anywhere.
 *
 * The rows come from scripts/v16/pair-coin.mjs --write-list, after the owner turned the coin on in the launch
 * contract. The site offers a coin only while the launch contract agrees with its row (lib/pairCoinStatus.ts).
 * Never remove a row: coins launched with it still need its name, price and trade route.
 */
export type PairCoin = {
  symbol: string;
  name: string;
  address: `0x${string}`;
  /** What the pair coin itself is paired with: OKB or one of the stablecoins. */
  base: "OKB" | "USDC" | "USDG" | "USDT0";
  /** Starting market caps in the pair coin's smallest unit, exactly as set in the launch contract. */
  presets: readonly [string, string, string];
};

export const PAIR_COINS: readonly PairCoin[] = [
  // pair-coins:start
  // pair-coins:end
];
