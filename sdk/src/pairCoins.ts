import type { Address } from "./addresses.js";

/** An OKPad coin that new coins can be paired with (V1.6 contracts only). */
export interface PairCoin {
  readonly symbol: string;
  readonly name: string;
  readonly address: Address;
  /** What the pair coin itself is paired with. */
  readonly base: "OKB" | "USDC" | "USDG" | "USDT0";
  /** Starting market caps in the pair coin's smallest unit, as set in DirectLaunchFactory. */
  readonly presets: readonly [string, string, string];
}

/**
 * The same rows as web/lib/pairCoins.ts (sdk/test/pair-coins.test.mjs compares them), written by
 * scripts/v16/pair-coin.mjs --write-list. A row is never removed: check quoteConfig on chain for what can be used now.
 */
export const PAIR_COINS: readonly PairCoin[] = [
  // pair-coins:start
  // pair-coins:end
];
