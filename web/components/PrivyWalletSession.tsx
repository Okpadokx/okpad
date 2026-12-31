"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, isAddress, type WalletClient } from "viem";
import { useActiveWallet, useExportWallet, usePrivy, useWallets, type ConnectedWallet } from "@privy-io/react-auth";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
import { readOkbBalance } from "@/lib/rpc";
import { readChainId, subscribeProvider, switchOrAddChain, walletErrorMessage, type EthereumProvider } from "@/lib/wallet";
import type { WalletBridgeProps, WalletKind } from "@/components/WalletSession";
import { forgetSignIn, rememberSignIn } from "@/lib/walletRestore";

function asProvider(provider: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }): EthereumProvider {
  return provider as EthereumProvider;
}

function chainIdFromWallet(wallet: ConnectedWallet | undefined, fallback: number | null): number | null {
  if (!wallet?.chainId) return fallback;
  const raw = wallet.chainId.includes(":") ? wallet.chainId.split(":")[1] : wallet.chainId;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isEmbedded(wallet: ConnectedWallet | undefined): boolean {
  const type = wallet?.walletClientType || "";
  return type === "privy" || type === "privy-v2";
}

function pickWallet(wallets: ConnectedWallet[], preferred?: string | null): ConnectedWallet | undefined {
  const ethereum = wallets.filter((wallet) => wallet.type === "ethereum" || !wallet.type);
  if (preferred) {
    const match = ethereum.find((wallet) => wallet.address.toLowerCase() === preferred.toLowerCase());
    if (match) return match;
  }
  // Before any other installed wallet, the one this person signed in with.
  return ethereum.find((wallet) => wallet.linked) ?? ethereum[0];
}

/** Reports the Privy wallet to WalletSessionHost and draws nothing. */
export function PrivyWalletSession({ onSession, loginWanted, onLoginOpened }: WalletBridgeProps) {
  const { ready, authenticated, login, logout, connectWallet } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { wallet: activeWallet } = useActiveWallet();
  const { exportWallet } = useExportWallet();
  const [chainKey, setChainKeyState] = useState<ChainKey>(DEFAULT_CHAIN);
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [provider, setProvider] = useState<EthereumProvider | null>(null);
  const [balance, setBalance] = useState(0n);
  const [status, setStatus] = useState("");
  const [connectError, setConnectError] = useState("");
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletKind, setWalletKind] = useState<WalletKind | null>(null);
  const activeWalletRef = useRef<ConnectedWallet | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const shownAccount = useRef(account);
  shownAccount.current = account;

  const detachProvider = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  // The site always shows X Layer mainnet. A wallet on another network only changes what it is asked to do.
  const applyWalletChain = useCallback((chainId: number) => {
    setWalletChainId(chainId);
    if (chainId !== CHAINS.mainnet.id) {
      setStatus("This wallet is not on X Layer.");
    } else {
      setStatus((current) => (current === "This wallet is not on X Layer." ? "" : current));
    }
  }, []);

  const attachProvider = useCallback(
    (next: EthereumProvider) => {
      detachProvider();
      unsubscribeRef.current = subscribeProvider(next, {
        onAccounts: (accounts) => {
          const first = accounts[0];
          if (!first || !isAddress(first)) {
            setAccount(null);
            setBalance(0n);
            setStatus("Wallet disconnected.");
            return;
          }
          setAccount(first);
          setStatus(`Connected ${first.slice(0, 6)}…${first.slice(-4)}`);
        },
        onChain: (chainIdHex) => {
          const chainId = Number(chainIdHex);
          if (!Number.isFinite(chainId)) return;
          applyWalletChain(chainId);
        },
      });
    },
    [applyWalletChain, detachProvider],
  );

  useEffect(() => () => detachProvider(), [detachProvider]);

  useEffect(() => {
    if (!ready || !walletsReady) return;
    if (!authenticated) {
      detachProvider();
      activeWalletRef.current = null;
      setAccount(null);
      setProvider(null);
      setBalance(0n);
      setWalletChainId(null);
      setWalletKind(null);
      return;
    }

    const preferred = activeWallet && "address" in activeWallet ? activeWallet.address : null;
    const nextWallet = pickWallet(wallets, preferred);
    if (!nextWallet || !isAddress(nextWallet.address)) return;

    let cancelled = false;
    (async () => {
      try {
        const nextProvider = asProvider(await nextWallet.getEthereumProvider());
        if (cancelled) return;
        let chainId = await readChainId(nextProvider).catch(() => chainIdFromWallet(nextWallet, CHAINS.mainnet.id) ?? CHAINS.mainnet.id);
        if (chainId !== CHAINS.mainnet.id) {
          // Ask MetaMask to add X Layer when it is missing, then switch. A refusal still connects.
          await switchOrAddChain(nextProvider, "mainnet").catch(() => undefined);
          if (cancelled) return;
          chainId = await readChainId(nextProvider).catch(() => chainId);
        }
        if (cancelled) return;
        activeWalletRef.current = nextWallet;
        setAccount(nextWallet.address as `0x${string}`);
        setProvider(nextProvider);
        setWalletKind(isEmbedded(nextWallet) ? "embedded" : "external");
        attachProvider(nextProvider);
        applyWalletChain(chainId);
        if (chainId === CHAINS.mainnet.id) setStatus(`Connected ${nextWallet.address.slice(0, 6)}…${nextWallet.address.slice(-4)}`);
      } catch (err) {
        if (cancelled) return;
        const message = walletErrorMessage(err, "Could not read the wallet", "connect");
        setConnectError(message);
        setStatus(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeWallet, applyWalletChain, attachProvider, authenticated, detachProvider, ready, wallets, walletsReady]);

  const refreshBalance = useCallback(async () => {
    if (!account) {
      setBalance(0n);
      return;
    }
    try {
      const next = await readOkbBalance(chainKey, account);
      if (shownAccount.current === account) setBalance(next);
    } catch {
      // A failed read is not an empty wallet, so the last known balance stays.
    }
  }, [account, chainKey]);

  useEffect(() => {
    setBalance(0n);
    refreshBalance();
    const id = setInterval(refreshBalance, 12_000);
    return () => clearInterval(id);
  }, [refreshBalance]);

  const walletClient = useMemo(() => {
    if (!provider) return null;
    return createWalletClient({ chain: viemChainFor(chainKey), transport: custom(provider) });
  }, [provider, chainKey]);

  const switchChain = useCallback(
    async (key: ChainKey) => {
      setChainKeyState(key);
      const active = activeWalletRef.current;
      if (!active) return;
      try {
        const nextProvider = asProvider(await active.getEthereumProvider());
        setProvider(nextProvider);
        attachProvider(nextProvider);
        await switchOrAddChain(nextProvider, key);
        const current = await readChainId(nextProvider);
        applyWalletChain(current);
      } catch {
        const current = provider ? await readChainId(provider).catch(() => null) : null;
        if (current !== null) applyWalletChain(current);
        else setStatus("This wallet is not on X Layer.");
      }
    },
    [applyWalletChain, attachProvider, provider],
  );

  const switchMainnet = useCallback(async () => {
    await switchChain("mainnet");
  }, [switchChain]);

  const disconnect = useCallback(() => {
    detachProvider();
    activeWalletRef.current = null;
    setAccount(null);
    setProvider(null);
    setBalance(0n);
    setWalletChainId(null);
    setWalletKind(null);
    setConnectError("");
    setStatus("Wallet disconnected.");
    void logout();
  }, [detachProvider, logout]);

  const exportEmbeddedWallet = useCallback(async () => {
    if (!account || walletKind !== "embedded") return;
    await exportWallet({ address: account });
  }, [account, exportWallet, walletKind]);

  // Signed in to OKPad but the wallet itself is not connected: Privy ignores login() then, so ask for the wallet.
  const openLogin = useCallback(() => {
    setConnectError("");
    if (authenticated) connectWallet();
    else login();
  }, [authenticated, connectWallet, login]);

  const value = useMemo(
    () => ({
      chainKey,
      setChainKey: setChainKeyState,
      account,
      provider,
      walletClient: walletClient as WalletClient | null,
      balance,
      detected: [],
      status,
      connectError,
      walletChainId,
      authMode: "privy" as const,
      walletKind,
      setStatus,
      clearConnectError: () => setConnectError(""),
      connectModalOpen: false,
      setConnectModalOpen: () => {},
      connect: async () => openLogin(),
      openLogin,
      connectAnother: () => connectWallet(),
      exportEmbeddedWallet: walletKind === "embedded" ? exportEmbeddedWallet : null,
      disconnect,
      switchChain,
      switchMainnet,
      refreshBalance,
    }),
    [
      chainKey,
      account,
      provider,
      walletClient,
      balance,
      status,
      connectError,
      walletChainId,
      walletKind,
      openLogin,
      connectWallet,
      exportEmbeddedWallet,
      disconnect,
      switchChain,
      switchMainnet,
      refreshBalance,
    ],
  );

  useEffect(() => onSession(value), [onSession, value]);
  useEffect(() => {
    if (!loginWanted || !ready) return;
    openLogin();
    onLoginOpened();
  }, [loginWanted, onLoginOpened, openLogin, ready]);
  useEffect(() => {
    if (!ready) return;
    if (authenticated) rememberSignIn();
    else forgetSignIn();
  }, [authenticated, ready]);
  return null;
}
