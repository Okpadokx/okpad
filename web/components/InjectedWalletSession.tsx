"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, isAddress } from "viem";
import type { WalletBridgeProps } from "@/components/WalletSession";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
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

/** Browser wallets without Privy. Reports its session to WalletSessionHost and draws nothing. */
export default function InjectedWalletSession({ onSession, loginWanted, onLoginOpened }: WalletBridgeProps) {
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

  useEffect(() => listenForEip6963(setDetected), []);

  useEffect(() => () => detachProvider(), [detachProvider]);

  const refreshBalance = useCallback(async () => {
    if (!account) {
      setBalance(0n);
      return;
    }
    try {
      const next = await readOkbBalance(chainKey, account);
      if (accountRef.current === account) setBalance(next);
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
      try {
        const result = await connectProvider(next);
        clearWalletDisconnected();
        rememberWalletProvider(providerStorageId(result.provider, detectedRef.current));
        const current = await readChainId(result.provider);
        setWalletChainId(current);
        if (current !== CHAINS[chainKey].id) {
          setStatus(`Switch the wallet to ${CHAINS[chainKey].name} chain ID ${CHAINS[chainKey].id}.`);
        }
        // Refusing the switch still connects. The header and the trade button then ask for it again.
        await switchOrAddChain(result.provider, chainKey).catch(() => undefined);
        const switched = await readChainId(result.provider);
        setAccount(result.address);
        setProvider(result.provider);
        attachProvider(result.provider);
        applyWalletChain(switched);
        setConnectError("");
        if (switched === CHAINS[chainKey].id) setStatus(`Connected ${result.address.slice(0, 6)}…${result.address.slice(-4)}`);
      } catch (err) {
        const message = walletErrorMessage(
          err,
          "Wallet connection failed",
          "connect",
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
      } catch {
        const current = await readChainId(provider).catch(() => null);
        if (current !== null) applyWalletChain(current);
        else setStatus("This wallet is not on X Layer.");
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

  useEffect(() => onSession(value), [onSession, value]);
  useEffect(() => {
    if (!loginWanted) return;
    setConnectModalOpen(true);
    onLoginOpened();
  }, [loginWanted, onLoginOpened]);
  return null;
}
