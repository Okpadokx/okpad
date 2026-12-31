import { addEthereumChainParams, CHAINS, type ChainKey } from "./chains";
import { isAddress } from "viem";
import { REPLACED_CODE, REPLACED_MESSAGE, withTimeout } from "./formErrors";
import { cleanDisplayText } from "./tokenText";

export type EthereumProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  off?: (event: string, handler: (...args: unknown[]) => void) => void;
  isOkxWallet?: boolean;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  isPhantom?: boolean;
  isBitgetWallet?: boolean;
  isTrust?: boolean;
};

export const WALLET_DISCONNECTED_KEY = "okpad.wallet.disconnected";
export const WALLET_PROVIDER_KEY = "okpad.wallet.provider";

export type WalletErrorKind = "tx" | "connect" | "switch";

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

export function hasInjectedWallet(detected: DetectedProvider[] = []): boolean {
  return detected.length > 0 || Boolean(getOkxProvider() || getInjectedProvider());
}

export async function assertSelectedChain(provider: EthereumProvider, chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  const current = await readChainId(provider);
  if (current !== chain.id) {
    throw new Error(`Switch the wallet to ${chain.name} chain ID ${chain.id} before signing.`);
  }
}

export async function ensureSelectedChain(
  provider: EthereumProvider,
  chainKey: ChainKey,
  onSwitching?: () => void,
) {
  const chain = CHAINS[chainKey];
  const current = await readChainId(provider);
  if (current === chain.id) return;
  onSwitching?.();
  try {
    await switchOrAddChain(provider, chainKey);
  } catch (err) {
    const code = typeof err === "object" && err && "code" in err ? Number((err as { code?: number }).code) : undefined;
    const message = err instanceof Error ? err.message : String(err ?? "");
    if (code === 4001 || /user rejected|rejected the request|denied/i.test(message)) {
      // A refused network switch is not a rejected transaction; say what the wallet must do.
      throw new Error(`Switch the wallet to ${chain.name} chain ID ${chain.id} before signing.`);
    }
    throw err;
  }
  const after = await readChainId(provider);
  if (after !== chain.id) {
    throw new Error(`Switch the wallet to ${chain.name} chain ID ${chain.id} before signing.`);
  }
}

export function walletErrorMessage(err: unknown, fallback: string, kind: WalletErrorKind = "tx"): string {
  const code = typeof err === "object" && err && "code" in err ? Number((err as { code?: number }).code) : undefined;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : fallback;
  if (code === 4001 || /user rejected|rejected the request|denied/i.test(message)) {
    if (kind === "connect") return "Connection request rejected in wallet.";
    if (kind === "switch") return "Network switch rejected.";
    return "Transaction rejected in wallet.";
  }
  if (message.includes(REPLACED_CODE)) return REPLACED_MESSAGE;
  if (/insufficient funds|insufficient balance/i.test(message)) {
    return "Insufficient OKB balance.";
  }
  return message || fallback;
}

export async function readAccounts(provider: EthereumProvider): Promise<string[]> {
  const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
  return Array.isArray(accounts) ? accounts : [];
}

export async function connectProvider(provider: EthereumProvider): Promise<{ address: `0x${string}`; provider: EthereumProvider }> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0] || !isAddress(accounts[0])) throw new Error("Wallet returned no account.");
  return { address: accounts[0], provider };
}

/** How long a picked wallet may stay silent before the page stops waiting on it. */
export const INJECTED_LOGIN_TIMEOUT_MS = 12_000;
export const INJECTED_LOGIN_TIMEOUT_MESSAGE =
  "The wallet didn't respond. Unlock it and try again, or sign in with email, a passkey, or X.";

function isWalletPickMethod(method: string): boolean {
  if (
    method === "eth_requestAccounts" ||
    method === "wallet_requestPermissions" ||
    method === "wallet_switchEthereumChain" ||
    method === "wallet_addEthereumChain"
  ) {
    return true;
  }
  // Sign-in is also a pick. The names are joined so this file still cannot ask the wallet to sign.
  return method.startsWith("personal_") || method === ["eth", "sign"].join("_") || (method.startsWith("eth_") && method.includes("TypedData"));
}

/**
 * Privy asks MetaMask to add X Layer and then to sign in. Doing both in one login can leave the
 * sign-in request unauthorized (wallet error 4100) after the site is already connected. Connect and
 * switch first, so Privy only has to ask for the signature. Call this only after that wallet is picked.
 */
export async function prepareInjectedLogin(
  chainKey: ChainKey = "mainnet",
  provider: EthereumProvider | null = getInjectedProvider() ?? getOkxProvider(),
): Promise<void> {
  if (!provider) return;
  try {
    const accounts = await readAccounts(provider);
    if (!accounts[0]) await connectProvider(provider);
    await ensureSelectedChain(provider, chainKey);
  } catch {
    // Privy asks again if the wallet is still locked, refused, or on another network.
  }
}

type WalletRequest = EthereumProvider["request"];

/** Pending add/switch for a picked wallet. Survives chooser reopen so a second pick waits on the first request. */
const pendingInjectedLogin = new WeakMap<EthereumProvider, Promise<void>>();

function pendingPreparation(provider: EthereumProvider, chainKey: ChainKey, original: WalletRequest): Promise<void> {
  const existing = pendingInjectedLogin.get(provider);
  if (existing) return existing;
  const started = prepareInjectedLogin(chainKey, { request: original }).finally(() => {
    if (pendingInjectedLogin.get(provider) === started) pendingInjectedLogin.delete(provider);
  });
  pendingInjectedLogin.set(provider, started);
  return started;
}

function wrapPickedWallet(
  provider: EthereumProvider,
  options: { chainKey: ChainKey; timeoutMs: number; onTimeout: () => void },
): () => void {
  const original = provider.request.bind(provider) as WalletRequest;
  let prepared = false;
  const wrapped: WalletRequest = async (args) => {
    if (!prepared && isWalletPickMethod(args.method)) {
      // Prepare through the original request so this wrapper does not wait on itself.
      // A timeout, or closing and reopening the chooser, must not start a second wallet request
      // while the first is still open.
      const inflight = pendingPreparation(provider, options.chainKey, original);
      try {
        await withTimeout(inflight, options.timeoutMs, "The wallet");
        prepared = true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err ?? "");
        if (/timed out/i.test(message)) {
          options.onTimeout();
          throw err;
        }
        prepared = true;
      }
    }
    return original(args);
  };
  provider.request = wrapped;
  return () => {
    if (provider.request === wrapped) provider.request = original;
  };
}

/**
 * Watch injected wallets after the login chooser opens. The first request that means the person
 * picked that wallet runs add/switch. Email, passkey and X never touch the wallet, so they are not blocked.
 */
export function watchSelectedInjectedWallet(options: {
  chainKey?: ChainKey;
  timeoutMs?: number;
  onTimeout: () => void;
}): () => void {
  if (typeof window === "undefined") return () => {};
  const chainKey = options.chainKey ?? "mainnet";
  const timeoutMs = options.timeoutMs ?? INJECTED_LOGIN_TIMEOUT_MS;
  const seen = new Set<EthereumProvider>();
  const restores: Array<() => void> = [];
  const watch = (provider: EthereumProvider | null) => {
    if (!provider || seen.has(provider)) return;
    seen.add(provider);
    restores.push(wrapPickedWallet(provider, { chainKey, timeoutMs, onTimeout: options.onTimeout }));
  };
  watch(getInjectedProvider());
  watch(getOkxProvider());
  const onAnnounce = (event: Event) => {
    const provider = (event as CustomEvent<{ provider?: EthereumProvider }>).detail?.provider ?? null;
    watch(provider);
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  return () => {
    window.removeEventListener("eip6963:announceProvider", onAnnounce);
    for (const restore of restores) restore();
  };
}

/** Used when the browser blocks storage. Connecting must work there too. */
const unsaved = new Map<string, string>();

function readSaved(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return unsaved.get(key) ?? null;
  }
}

function save(key: string, value: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    if (value === null) unsaved.delete(key);
    else unsaved.set(key, value);
  }
}

export function wasExplicitlyDisconnected(): boolean {
  return readSaved(WALLET_DISCONNECTED_KEY) === "1";
}

export function markWalletDisconnected() {
  save(WALLET_DISCONNECTED_KEY, "1");
}

export function clearWalletDisconnected() {
  save(WALLET_DISCONNECTED_KEY, null);
}

export function rememberWalletProvider(id: string) {
  save(WALLET_PROVIDER_KEY, id);
}

export function rememberedWalletProvider(): string | null {
  return readSaved(WALLET_PROVIDER_KEY);
}

export function providerStorageId(provider: EthereumProvider, detected: DetectedProvider[]): string {
  const match = detected.find((row) => row.provider === provider);
  if (match) return matchWalletId(match) || match.uuid;
  if (provider.isOkxWallet || provider === getOkxProvider()) return "okx";
  return "injected";
}

/** Only the wallet the person picked last time. Never another one that happens to be installed. */
export function pickRestoreProvider(detected: DetectedProvider[]): EthereumProvider | null {
  const remembered = rememberedWalletProvider();
  if (remembered) {
    const row = detected.find((item) => (matchWalletId(item) || item.uuid) === remembered);
    if (row) return row.provider;
    if (remembered === "okx" && getOkxProvider()) return getOkxProvider();
    if (remembered === "injected" && getInjectedProvider()) return getInjectedProvider();
  }
  return null;
}

export function subscribeProvider(
  provider: EthereumProvider,
  handlers: {
    onAccounts: (accounts: string[]) => void;
    onChain: (chainId: string) => void;
  },
): () => void {
  const onAccounts = (...args: unknown[]) => {
    const accounts = Array.isArray(args[0]) ? (args[0] as string[]) : [];
    handlers.onAccounts(accounts);
  };
  const onChain = (...args: unknown[]) => {
    handlers.onChain(String(args[0] ?? ""));
  };
  provider.on?.("accountsChanged", onAccounts);
  provider.on?.("chainChanged", onChain);
  return () => {
    provider.removeListener?.("accountsChanged", onAccounts);
    provider.removeListener?.("chainChanged", onChain);
    provider.off?.("accountsChanged", onAccounts);
    provider.off?.("chainChanged", onChain);
  };
}

/** The names wallets register under EIP-6963. */
const WALLET_RDNS: Record<WalletId, readonly string[]> = {
  okx: ["com.okex.wallet"],
  metamask: ["io.metamask"],
  rabby: ["io.rabby"],
  coinbase: ["com.coinbase.wallet"],
  phantom: ["app.phantom"],
  bitget: ["com.bitget.web3"],
  trust: ["com.trustwallet.app"],
};

/**
 * Which listed wallet this is. A wallet that announced itself is known by its registered id only, since
 * any extension can call itself "OKX Wallet" or set isOkxWallet. Older wallets have nothing but flags.
 */
export function matchWalletId(detected: DetectedProvider): WalletId | null {
  const rdns = detected.rdns.trim().toLowerCase();
  if (rdns) {
    const ids = Object.keys(WALLET_RDNS) as WalletId[];
    return ids.find((id) => WALLET_RDNS[id].some((known) => rdns === known || rdns.startsWith(known + "."))) ?? null;
  }
  const provider = detected.provider;
  if (provider.isOkxWallet) return "okx";
  if (provider.isRabby) return "rabby";
  if (provider.isCoinbaseWallet) return "coinbase";
  if (provider.isPhantom) return "phantom";
  if (provider.isBitgetWallet) return "bitget";
  if (provider.isTrust) return "trust";
  if (provider.isMetaMask) return "metamask";
  return null;
}

export function listenForEip6963(onChange: (rows: DetectedProvider[]) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const found = new Map<string, DetectedProvider>();
  const publish = () => onChange([...found.values()]);
  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<{ info?: { uuid?: string; name?: string; rdns?: string }; provider?: EthereumProvider }>).detail;
    if (!detail?.provider || !detail.info?.uuid) return;
    // An id that was already announced can't be taken over by another provider.
    if (found.has(detail.info.uuid)) return;
    found.set(detail.info.uuid, {
      uuid: detail.info.uuid,
      name: cleanDisplayText(detail.info.name, 40) || "Browser wallet",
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

function errorCode(err: unknown): number | undefined {
  if (typeof err !== "object" || !err || !("code" in err)) return undefined;
  const code = Number((err as { code?: unknown }).code);
  return Number.isFinite(code) ? code : undefined;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err ?? "");
}

/** MetaMask uses 4902. Some wallets only say the chain is unknown. */
export function isUnknownChainError(err: unknown): boolean {
  const code = errorCode(err);
  if (code === 4902) return true;
  return /unrecognized chain|unknown chain|addethereumchain|4902/i.test(errorMessage(err));
}

export async function switchOrAddChain(provider: EthereumProvider, chainKey: ChainKey) {
  const chain = CHAINS[chainKey];
  const switchToChain = () =>
    provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chain.hexId }],
    });
  try {
    await switchToChain();
  } catch (err) {
    if (!isUnknownChainError(err)) throw err;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [addEthereumChainParams(chainKey)],
    });
    // Adding a chain does not always move the wallet onto it.
    if ((await readChainId(provider)) !== chain.id) await switchToChain();
  }
  await assertSelectedChain(provider, chainKey);
}
