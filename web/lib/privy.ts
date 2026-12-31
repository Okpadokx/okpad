import { defineChain } from "viem";
import { addEthereumChainParams, CHAINS } from "./chains";
import { PRIVY_APP_ID } from "./config";

export { PRIVY_APP_ID };

const mainnet = CHAINS.mainnet;
const addMainnet = addEthereumChainParams("mainnet");

export const xlayerMainnet = defineChain({
  id: mainnet.id,
  name: addMainnet.chainName,
  nativeCurrency: addMainnet.nativeCurrency,
  rpcUrls: { default: { http: addMainnet.rpcUrls } },
  blockExplorers: {
    default: { name: "OKLink", url: addMainnet.blockExplorerUrls[0]! },
  },
});

export function privyEnabled(): boolean {
  return PRIVY_APP_ID.length > 0;
}
