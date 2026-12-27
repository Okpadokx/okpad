"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createWalletClient, custom, type WalletClient } from "viem";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
import { readOkbBalance } from "@/lib/rpc";
import {
  connectProvider,
  listenForEip6963,
  switchOrAddChain,
  walletErrorMessage,
  type DetectedProvider,
  type EthereumProvider,
} from "@/lib/wallet";

type WalletSessionValue = {
  chainKey: ChainKey;
  setChainKey: (key: ChainKey) => void;
  account: `0x${string}` | null;
  provider: EthereumProvider | null;
  walletClient: WalletClient | null;
  balance: bigint;
  detected: DetectedProvider[];
  status: string;
  setStatus: (value: string) => void;
  connect: (provider: EthereumProvider) => Promise<void>;
  disconnect: () => void;
  switchChain: (key: ChainKey) => Promise<void>;
  switchMainnet: () => Promise<void>;
  refreshBalance: () => Promise<void>;
};

const WalletSessionContext = createContext<WalletSessionValue | null>(null);

export function WalletSessionProvider({ children }: { children: React.ReactNode }) {
  const [chainKey, setChainKeyState] = useState<ChainKey>(DEFAULT_CHAIN);
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [provider, setProvider] = useState<EthereumProvider | null>(null);
  const [balance, setBalance] = useState(0n);
  const [detected, setDetected] = useState<DetectedProvider[]>([]);
  const [status, setStatus] = useState("");

  useEffect(() => listenForEip6963(setDetected), []);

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

  const walletClient = useMemo(() => {
    if (!provider) return null;
    return createWalletClient({ chain: viemChainFor(chainKey), transport: custom(provider) });
  }, [provider, chainKey]);

  const connect = useCallback(
    async (next: EthereumProvider) => {
      try {
        const result = await connectProvider(next);
        const current = Number((await result.provider.request({ method: "eth_chainId" })) as string);
        if (current !== CHAINS[chainKey].id) {
          setStatus(`Switch the wallet to ${CHAINS[chainKey].name} chain ID ${CHAINS[chainKey].id}.`);
        }
        await switchOrAddChain(result.provider, chainKey);
        setAccount(result.address);
        setProvider(result.provider);
        setStatus(`Connected ${result.address.slice(0, 6)}…${result.address.slice(-4)}`);
      } catch (err) {
        setStatus(walletErrorMessage(err, "Wallet connection failed"));
        throw err;
      }
    },
    [chainKey],
  );

  const disconnect = useCallback(() => {
    setAccount(null);
    setProvider(null);
    setBalance(0n);
    setStatus("Wallet disconnected.");
  }, []);

  const switchChain = useCallback(
    async (key: ChainKey) => {
      setChainKeyState(key);
      if (!provider) return;
      try {
        await switchOrAddChain(provider, key);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : "Could not switch network");
      }
    },
    [provider],
  );

  const switchMainnet = useCallback(async () => {
    await switchChain("mainnet");
  }, [switchChain]);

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
      setStatus,
      connect,
      disconnect,
      switchChain,
      switchMainnet,
      refreshBalance,
    }),
    [chainKey, account, provider, walletClient, balance, detected, status, connect, disconnect, switchChain, switchMainnet, refreshBalance],
  );

  return <WalletSessionContext.Provider value={value}>{children}</WalletSessionContext.Provider>;
}

export function useWalletSession() {
  const value = useContext(WalletSessionContext);
  if (!value) throw new Error("Wallet session is missing.");
  return value;
}
