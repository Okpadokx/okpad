import { isHiddenExploreToken, isImpersonationToken } from "@/lib/config";
import type { ChainKey } from "@/lib/chains";
import { attachUsdPrices } from "@/lib/prices";
import { price18FromSwap, readHolders, readLaunchpadState, readSwapHistory, readTradeTape, type TokenRow } from "@/lib/rpc";

/** Reads a token straight from X Layer when OKPad's own API can't answer. */
export async function readTokenFromChain(chainKey: ChainKey, address: string): Promise<{ found: TokenRow | null; deployed: boolean; impersonation: boolean }> {
  const state = await readLaunchpadState(chainKey);
  if (isHiddenExploreToken(address)) return { found: null, deployed: state.deployed, impersonation: false };
  const priced = await attachUsdPrices(chainKey, state.tokens);
  const found = priced.find((row) => row.address.toLowerCase() === address.toLowerCase()) ?? null;
  if (!found && state.incompleteSuites?.length) throw new Error("Token list is incomplete right now.");
  // Tokens that impersonate OKPad show the unofficial-token notice instead of the trading view.
  const impersonation = found !== null && isImpersonationToken(found);
  return { found: impersonation ? null : found, deployed: state.deployed, impersonation };
}

export async function readMarketFromChain(chainKey: ChainKey, token: TokenRow) {
  const [holders, tape, history] = await Promise.all([
    readHolders(chainKey, token.address).catch(() => []),
    readTradeTape(chainKey, [token]).catch(() => []),
    readSwapHistory(chainKey, [token]).catch(() => []),
  ]);
  const points = history.map((swap) => ({
    token: token.address,
    timestamp: swap.timestamp || 0,
    blockNumber: swap.blockNumber,
    price: price18FromSwap(token, swap),
    okb: swap.okb,
  }));
  // The tape read omits timestamps. Reuse the history timestamps when available.
  const timestamps = new Map(history.map((swap) => [swap.txHash, swap.timestamp]));
  return { holders, tape: tape.map((swap) => ({ ...swap, timestamp: timestamps.get(swap.txHash) })), points };
}
