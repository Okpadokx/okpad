import { CHAINS, type ChainKey } from "./chains";
import { isAddress } from "viem";

export type EthereumProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  isOkxWallet?: boolean;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  isPhantom?: boolean;
  isBitgetWallet?: boolean;
  isTrust?: boolean;
};

export type WalletId = "okx" | "metamask" | "rabby" | "coinbase" | "phantom" | "bitget" | "trust";

export type WalletOption = {
  id: WalletId;
  name: string;
  featured?: boolean;
  installUrl: string;
  deepLink: (pageUrl: string) => string;
};

export type DetectedProvider = {
  uuid: string;
  name: string;
  rdns: string;
  provider: EthereumProvider;
};

export const WALLET_OPTIONS: WalletOption[] = [
  {
    id: "okx",
    name: "OKX Wallet",
    featured: true,
    installUrl: "https://www.okx.com/download",
    deepLink: (pageUrl) => `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(pageUrl)}`,
  },
  {
    id: "metamask",
    name: "MetaMask",
    installUrl: "https://metamask.io/download/",
    deepLink: (pageUrl) => `https://metamask.app.link/dapp/${pageUrl.replace(/^https?:\/\//, "")}`,
  },
  {
    id: "rabby",
    name: "Rabby",
    installUrl: "https://rabby.io/",
    deepLink: () => "https://rabby.io/",
  },
  {
    id: "coinbase",
    name: "Coinbase Wallet",
    installUrl: "https://www.coinbase.com/wallet/downloads",
    deepLink: (pageUrl) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(pageUrl)}`,
  },
  {
    id: "phantom",
    name: "Phantom",
    installUrl: "https://phantom.com/download",
    deepLink: (pageUrl) => `https://phantom.app/ul/browse/${encodeURIComponent(pageUrl)}`,
  },
  {
    id: "bitget",
    name: "Bitget Wallet",
    installUrl: "https://web3.bitget.com/en/wallet-download",
    deepLink: (pageUrl) => `https://bkcode.vip?action=dapp&url=${encodeURIComponent(pageUrl)}`,
  },
  {
    id: "trust",
    name: "Trust Wallet",
    installUrl: "https://trustwallet.com/download",
    deepLink: (pageUrl) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(pageUrl)}`,
  },
];

declare global {
  interface Window {
    okxwallet?: EthereumProvider;
    ethereum?: EthereumProvider;
  }
}

export function getOkxProvider(): EthereumProvider | null {
  if (typeof window === "undefined") return null;
  return window.okxwallet ?? null;
}

export function getInjectedProvider(): EthereumProvider | null {
  if (typeof window === "undefined") return null;
  return window.ethereum ?? null;
}

export function assertAddress(value: string, label: string): `0x${string}` {
  if (!isAddress(value)) throw new Error(`${label} is not a valid address.`);
  return value;
}

export async function readChainId(provider: EthereumProvider): Promise<number> {
  const hex = (await provider.request({ method: "eth_chainId" })) as string;
  return Number(hex);
}

export async function assertSelectedChain(provider: EthereumProvider, chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  const current = await readChainId(provider);
  if (current !== chain.id) {
    throw new Error(`Switch the wallet to ${chain.name} chain ID ${chain.id} before signing.`);
  }
}

export function walletErrorMessage(err: unknown, fallback: string): string {
  const code = typeof err === "object" && err && "code" in err ? Number((err as { code?: number }).code) : undefined;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : fallback;
  if (code === 4001 || /user rejected|rejected the request|denied/i.test(message)) {
    return "Transaction rejected in wallet.";
  }
  if (/insufficient funds|insufficient balance/i.test(message)) {
    return "Insufficient OKB balance.";
  }
  return message || fallback;
}

export async function connectWallet(prefer: "okx" | "injected"): Promise<{ address: `0x${string}`; provider: EthereumProvider }> {
  const provider = prefer === "okx" ? getOkxProvider() || getInjectedProvider() : getInjectedProvider() || getOkxProvider();
  if (!provider) {
    throw new Error(prefer === "okx" ? "OKX Wallet is not installed." : "No injected EVM wallet found.");
  }
  return connectProvider(provider);
}

export async function connectProvider(provider: EthereumProvider): Promise<{ address: `0x${string}`; provider: EthereumProvider }> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0] || !isAddress(accounts[0])) throw new Error("Wallet returned no account.");
  return { address: accounts[0], provider };
}

export async function personalSign(provider: EthereumProvider, address: string, message: string): Promise<string> {
  const signature = (await provider.request({
    method: "personal_sign",
    params: [message, address],
  })) as string;
  if (!signature || typeof signature !== "string") throw new Error("Wallet did not return a signature.");
  return signature;
}

export function matchWalletId(detected: DetectedProvider): WalletId | null {
  const rdns = detected.rdns.toLowerCase();
  const name = detected.name.toLowerCase();
  const provider = detected.provider;
  if (provider.isOkxWallet || rdns.includes("okx") || name.includes("okx")) return "okx";
  if (provider.isRabby || rdns.includes("rabby") || name.includes("rabby")) return "rabby";
  if (provider.isCoinbaseWallet || rdns.includes("coinbase") || name.includes("coinbase")) return "coinbase";
  if (provider.isPhantom || rdns.includes("phantom") || name.includes("phantom")) return "phantom";
  if (provider.isBitgetWallet || rdns.includes("bitget") || rdns.includes("bitkeep") || name.includes("bitget")) return "bitget";
  if (provider.isTrust || rdns.includes("trust") || name.includes("trust")) return "trust";
  if (provider.isMetaMask || rdns.includes("metamask") || name.includes("metamask")) return "metamask";
  return null;
}

export function listenForEip6963(onChange: (rows: DetectedProvider[]) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const found = new Map<string, DetectedProvider>();
  const publish = () => onChange([...found.values()]);
  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<{ info?: { uuid?: string; name?: string; rdns?: string }; provider?: EthereumProvider }>).detail;
    if (!detail?.provider || !detail.info?.uuid) return;
    found.set(detail.info.uuid, {
      uuid: detail.info.uuid,
      name: detail.info.name || "Browser wallet",
      rdns: detail.info.rdns || "",
      provider: detail.provider,
    });
    publish();
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  if (window.okxwallet) {
    found.set("legacy-okx", { uuid: "legacy-okx", name: "OKX Wallet", rdns: "com.okex.wallet", provider: window.okxwallet });
  }
  if (window.ethereum) {
    found.set("legacy-injected", {
      uuid: "legacy-injected",
      name: "Browser wallet",
      rdns: "",
      provider: window.ethereum,
    });
  }
  publish();
  return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
}

export async function switchOrAddChain(provider: EthereumProvider, chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chain.hexId }],
    });
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code !== 4902) throw err;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chain.hexId,
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: [chain.rpcUrl, chain.fallbackRpcUrl].filter(Boolean),
          blockExplorerUrls: [chain.explorer],
        },
      ],
    });
  }
  await assertSelectedChain(provider, chainKey);
}
