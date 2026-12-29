"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, type WalletClient } from "viem";
import { isAddress } from "viem";
import { CHAINS, DEFAULT_CHAIN, chainKeyFromId, viemChainFor, type ChainKey } from "@/lib/chains";
import { readOkbBalance } from "@/lib/rpc";
import {
  clearWalletDisconnected,
  connectProvider,
  listenForEip6963,
  markWalletDisconnected,
  pickRestoreProvider,
  providerStorageId,
  readAccounts,
  readChainId,
  rememberWalletProvider,
  subscribeProvider,
  switchOrAddChain,
  walletErrorMessage,
  wasExplicitlyDisconnected,
  type DetectedProvider,
  type EthereumProvider,
} from "@/lib/wallet";

export type WalletKind = "embedded" | "external";

export type WalletSessionValue = {
  chainKey: ChainKey;
  setChainKey: (key: ChainKey) => void;
  account: `0x${string}` | null;
  provider: EthereumProvider | null;
  walletClient: WalletClient | null;
  balance: bigint;
  detected: DetectedProvider[];
  status: string;
  connectError: string;
  walletChainId: number | null;
  authMode: "injected" | "privy";
  walletKind: WalletKind | null;
  setStatus: (value: string) => void;
  clearConnectError: () => void;
  connectModalOpen: boolean;
  setConnectModalOpen: (open: boolean) => void;
  connect: (provider: EthereumProvider) => Promise<void>;
  openLogin: () => void;
  connectAnother: () => void;
  exportEmbeddedWallet: (() => Promise<void>) | null;
  disconnect: () => void;
  switchChain: (key: ChainKey) => Promise<void>;
  switchMainnet: () => Promise<void>;
  refreshBalance: () => Promise<void>;
};

export const WalletSessionContext = createContext<WalletSessionValue | null>(null);

export function WalletSessionProvider({ children }: { children: React.ReactNode }) {
  const [chainKey, setChainKeyState] = useState<ChainKey>(DEFAULT_CHAIN);
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [provider, setProvider] = useState<EthereumProvider | null>(null);
  const [balance, setBalance] = useState(0n);
  const [detected, setDetected] = useState<DetectedProvider[]>([]);
  const [status, setStatus] = useState("");
  const [connectError, setConnectError] = useState("");
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const detectedRef = useRef<DetectedProvider[]>([]);
  const accountRef = useRef<`0x${string}` | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const restoredRef = useRef(false);

  detectedRef.current = detected;
  accountRef.current = account;

  const detachProvider = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  const applyWalletChain = useCallback((chainId: number) => {
    setWalletChainId(chainId);
    const nextKey = chainKeyFromId(chainId);
    if (nextKey) setChainKeyState(nextKey);
    if (chainId !== CHAINS.mainnet.id) {
      setStatus("Switch back to X Layer 196.");
    } else {
      setStatus((current) => (current === "Switch back to X Layer 196." ? "" : current));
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

  useEffect(() => listenForEip6963(setDetected), []);

  useEffect(() => () => detachProvider(), [detachProvider]);

  const refreshBalance = useCallback(async () => {
    if (!account) {
      setBalance(0n);
      return;
    }
    try {
      setBalance(await readOkbBalance(chainKey, account));
    } catch {
      setBalance(0n);
    }
  }, [account, chainKey]);

  useEffect(() => {
    refreshBalance();
    const id = setInterval(refreshBalance, 12_000);
    return () => clearInterval(id);
  }, [refreshBalance]);

  useEffect(() => {
    if (restoredRef.current || account || wasExplicitlyDisconnected()) return;
    const next = pickRestoreProvider(detected);
    if (!next) return;
    let cancelled = false;
    restoredRef.current = true;
    (async () => {
      try {
        const accounts = await readAccounts(next);
        if (cancelled || !accounts[0] || !isAddress(accounts[0])) {
          restoredRef.current = false;
          return;
        }
        const chainId = await readChainId(next);
        if (cancelled) return;
        setAccount(accounts[0]);
        setProvider(next);
        attachProvider(next);
        applyWalletChain(chainId);
        rememberWalletProvider(providerStorageId(next, detectedRef.current));
      } catch {
        restoredRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
      if (!accountRef.current) restoredRef.current = false;
    };
  }, [account, applyWalletChain, attachProvider, detected]);

  const walletClient = useMemo(() => {
    if (!provider) return null;
    return createWalletClient({ chain: viemChainFor(chainKey), transport: custom(provider) });
  }, [provider, chainKey]);

  const connect = useCallback(
    async (next: EthereumProvider) => {
      setConnectError("");
      let stage: "connect" | "switch" = "connect";
      try {
        const result = await connectProvider(next);
        clearWalletDisconnected();
        rememberWalletProvider(providerStorageId(result.provider, detectedRef.current));
        const current = await readChainId(result.provider);
        setWalletChainId(current);
        if (current !== CHAINS[chainKey].id) {
          setStatus(`Switch the wallet to ${CHAINS[chainKey].name} chain ID ${CHAINS[chainKey].id}.`);
        }
        stage = "switch";
        await switchOrAddChain(result.provider, chainKey);
        const switched = await readChainId(result.provider);
        setAccount(result.address);
        setProvider(result.provider);
        attachProvider(result.provider);
        applyWalletChain(switched);
        setConnectError("");
        setStatus(`Connected ${result.address.slice(0, 6)}…${result.address.slice(-4)}`);
      } catch (err) {
        const message = walletErrorMessage(
          err,
          stage === "switch" ? "Could not switch network" : "Wallet connection failed",
          stage,
        );
        setConnectError(message);
        setStatus(message);
        throw err;
      }
    },
    [applyWalletChain, attachProvider, chainKey],
  );

  const disconnect = useCallback(() => {
    markWalletDisconnected();
    detachProvider();
    setAccount(null);
    setProvider(null);
    setBalance(0n);
    setWalletChainId(null);
    setConnectError("");
    setStatus("Wallet disconnected.");
  }, [detachProvider]);

  const switchChain = useCallback(
    async (key: ChainKey) => {
      setChainKeyState(key);
      if (!provider) return;
      try {
        await switchOrAddChain(provider, key);
        const current = await readChainId(provider);
        applyWalletChain(current);
      } catch (err) {
        const message = walletErrorMessage(err, "Could not switch network", "switch");
        setConnectError(message);
        setStatus(message);
      }
    },
    [applyWalletChain, provider],
  );

  const switchMainnet = useCallback(async () => {
    await switchChain("mainnet");
  }, [switchChain]);

  const clearConnectError = useCallback(() => setConnectError(""), []);

  const value = useMemo(
    () => ({
      chainKey,
      setChainKey: setChainKeyState,
      account,
      provider,
      walletClient,
      balance,
      detected,
      status,
      connectError,
      walletChainId,
      authMode: "injected" as const,
      walletKind: account ? ("external" as const) : null,
      setStatus,
      clearConnectError,
      connectModalOpen,
      setConnectModalOpen,
      connect,
      openLogin: () => setConnectModalOpen(true),
      connectAnother: () => {},
      exportEmbeddedWallet: null,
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
      detected,
      status,
      connectError,
      walletChainId,
      connectModalOpen,
      clearConnectError,
      connect,
      disconnect,
      switchChain,
      switchMainnet,
      refreshBalance,
    ],
  );

  return <WalletSessionContext.Provider value={value}>{children}</WalletSessionContext.Provider>;
}

export function useWalletSession() {
  const value = useContext(WalletSessionContext);
  if (!value) throw new Error("Wallet session is missing.");
  return value;
}
