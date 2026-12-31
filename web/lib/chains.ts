import { defineChain } from "viem";

export type ChainKey = "testnet" | "mainnet";

export type XLayerChain = {
  key: ChainKey;
  id: number;
  hexId: `0x${string}`;
  name: string;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  explorer: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  wokb?: `0x${string}`;
  v3Factory?: `0x${string}`;
  positionManager?: `0x${string}`;
  quoterV2?: `0x${string}`;
  swapRouter02?: `0x${string}`;
};

export const CHAINS: Record<ChainKey, XLayerChain> = {
  testnet: {
    key: "testnet",
    id: 1952,
    hexId: "0x7a0",
    name: "X Layer Testnet",
    rpcUrl: "https://testrpc.xlayer.tech/terigon",
    fallbackRpcUrl: "https://xlayertestrpc.okx.com/terigon",
    explorer: "https://www.okx.com/web3/explorer/xlayer-test",
    nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  },
  mainnet: {
    key: "mainnet",
    id: 196,
    hexId: "0xc4",
    name: "X Layer Mainnet",
    rpcUrl: "https://rpc.xlayer.tech",
    fallbackRpcUrl: "https://xlayerrpc.okx.com",
    explorer: "https://www.okx.com/web3/explorer/xlayer",
    nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
    wokb: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
    v3Factory: "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804",
    positionManager: "0x315e413A11AB0df498eF83873012430ca36638Ae",
    quoterV2: "0xD1b797D92d87B688193A2B976eFc8D577D204343",
    swapRouter02: "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA",
  },
};

export const DEFAULT_CHAIN: ChainKey = "mainnet";

/** Explorer MetaMask stores when the site asks it to add X Layer. */
export const XLAYER_WALLET_EXPLORER = "https://www.oklink.com/xlayer";

/** Params for `wallet_addEthereumChain`. MetaMask does not ship X Layer. */
export function addEthereumChainParams(chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  return {
    chainId: chain.hexId,
    chainName: chain.key === "mainnet" ? "X Layer" : chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: [chain.rpcUrl],
    blockExplorerUrls: [chain.key === "mainnet" ? XLAYER_WALLET_EXPLORER : chain.explorer],
  };
}

export function explorerAddressUrl(chainKey: ChainKey, address: string): string {
  return `${CHAINS[chainKey].explorer}/address/${address}`;
}

export function chainKeyFromId(chainId: number): ChainKey | null {
  if (chainId === CHAINS.mainnet.id) return "mainnet";
  if (chainId === CHAINS.testnet.id) return "testnet";
  return null;
}

export function viemChainFor(chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  return defineChain({
    id: chain.id,
    name: chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: { default: { http: rpcUrlsFor(chain) } },
  });
}

export function rpcUrlsFor(chain: XLayerChain): string[] {
  const preferred =
    chain.key === "mainnet"
      ? [process.env.NEXT_PUBLIC_XLAYER_RPC_URL, process.env.NEXT_PUBLIC_MAINNET_RPC_URL]
      : [process.env.NEXT_PUBLIC_TESTNET_RPC_URL];
  const urls = [...preferred, chain.rpcUrl, chain.fallbackRpcUrl]
    .map((url) => (url || "").trim())
    .filter(Boolean);
  return [...new Set(urls)];
}
