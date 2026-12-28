import { defineChain } from "viem";
import { PRIVY_APP_ID } from "./config";

export { PRIVY_APP_ID };

export const xlayerMainnet = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.xlayer.tech"] } },
  blockExplorers: {
    default: { name: "OKX Explorer", url: "https://www.okx.com/web3/explorer/xlayer" },
  },
});

export function privyEnabled(): boolean {
  return PRIVY_APP_ID.length > 0;
}
