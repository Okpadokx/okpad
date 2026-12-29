import type { Address } from "viem";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const DEFAULT_BUYBACK_SLIPPAGE_BPS = 100n; // 1.00%
const BPS_DENOMINATOR = 10_000n;

/** True when automatic buyback and burn is active for a locked main platform token. */
export function isAutomaticBuybackActive(params: {
  deployed: boolean;
  mainTokenLocked: boolean;
  mainToken: Address | null | undefined;
}): boolean {
  if (!params.deployed) return false;
  if (!params.mainTokenLocked) return false;
  if (!params.mainToken || params.mainToken.toLowerCase() === ZERO_ADDRESS) return false;
  return true;
}

/**
 * Computes a non-trivial slippage floor (minTokensOut) from a live QuoterV2 quote.
 * Rejects zero or dust quotes so callers never submit a 1-wei minTokensOut buyback.
 */
export function computeBuybackMinOut(
  quotedOut: bigint,
  slippageBps: bigint = DEFAULT_BUYBACK_SLIPPAGE_BPS,
): bigint {
  if (quotedOut <= 1n) {
    throw new Error("Unable to quote buyback output. Refusing to send an unprotected buyback.");
  }
  if (slippageBps < 0n || slippageBps >= BPS_DENOMINATOR) {
    throw new Error("Invalid buyback slippage tolerance.");
  }
  const minOut = (quotedOut * (BPS_DENOMINATOR - slippageBps)) / BPS_DENOMINATOR;
  if (minOut <= 1n) {
    throw new Error("Quoted buyback output is too small for safe slippage protection.");
  }
  return minOut;
}
