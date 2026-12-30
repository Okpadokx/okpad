import { isHiddenExploreToken } from "@/lib/config";
import type { ChainKey } from "@/lib/chains";
import { attachUsdPrices } from "@/lib/prices";
import { priceFromSwap, readHolders, readLaunchpadState, readSwapHistory, readTradeTape, type TokenRow } from "@/lib/rpc";

/** Reads a token straight from X Layer when OKPad's own API can't answer. */
export async function readTokenFromChain(chainKey: ChainKey, address: string): Promise<{ found: TokenRow | null; deployed: boolean }> {
  const state = await readLaunchpadState(chainKey);
  if (isHiddenExploreToken(address)) return { found: null, deployed: state.deployed };
  const priced = await attachUsdPrices(chainKey, state.tokens);
  const found = priced.find((row) => row.address.toLowerCase() === address.toLowerCase()) ?? null;
  if (!found && state.incompleteSuites?.length) throw new Error("Token list is incomplete right now.");
  return { found, deployed: state.deployed };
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
    price: priceFromSwap(token, swap),
    okb: swap.okb,
  }));
  return { holders, tape, points };
}
