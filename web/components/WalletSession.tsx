"use client";

import { createContext, useContext } from "react";
import type { WalletClient } from "viem";
import type { ChainKey } from "@/lib/chains";
import type { DetectedProvider, EthereumProvider } from "@/lib/wallet";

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
  /** True between pressing Connect and the sign-in window opening, while the wallet code loads. */
  loginPending: boolean;
  /** Starts loading the wallet code early, for example when someone points at a Connect button. */
  warmUp: () => void;
  connectAnother: () => void;
  exportEmbeddedWallet: (() => Promise<void>) | null;
  disconnect: () => void;
  switchChain: (key: ChainKey) => Promise<void>;
  switchMainnet: () => Promise<void>;
  refreshBalance: () => Promise<void>;
};

/** What an active wallet connection reports. WalletSessionHost adds the rest. */
export type WalletSessionCore = Omit<WalletSessionValue, "loginPending" | "warmUp">;

export type WalletBridgeProps = {
  onSession: (session: WalletSessionCore) => void;
  /** Someone pressed Connect before this was ready. */
  loginWanted: boolean;
  onLoginOpened: () => void;
};

export const WalletSessionContext = createContext<WalletSessionValue | null>(null);

export function useWalletSession() {
  const value = useContext(WalletSessionContext);
  if (!value) throw new Error("Wallet session is missing.");
  return value;
}
