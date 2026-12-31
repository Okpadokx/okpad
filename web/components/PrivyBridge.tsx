"use client";

import { memo } from "react";
import { PrivyProvider, type PrivyClientConfig, type WalletListEntry } from "@privy-io/react-auth";
import { PrivyWalletSession } from "@/components/PrivyWalletSession";
import type { WalletBridgeProps } from "@/components/WalletSession";
import { PRIVY_APP_ID, xlayerMainnet } from "@/lib/privy";
import { en } from "@/messages/en";

const WALLET_LIST: WalletListEntry[] = [
  "okx_wallet",
  "metamask",
  "rabby_wallet",
  "phantom",
  "coinbase_wallet",
  "rainbow",
  "wallet_connect",
  "detected_ethereum_wallets",
];

/** One object for the life of the page. A new one on every render makes Privy start over each time. */
const CONFIG: PrivyClientConfig = {
  defaultChain: xlayerMainnet,
  supportedChains: [xlayerMainnet],
  loginMethods: ["wallet", "email", "passkey", "twitter"],
  embeddedWallets: {
    ethereum: { createOnLogin: "users-without-wallets" },
  },
  appearance: {
    theme: "dark",
    accentColor: "#00E589",
    logo: "/okpad-logo.svg",
    walletChainType: "ethereum-only",
    walletList: WALLET_LIST,
    landingHeader: en.PrivyBridge.connectToOkpad,
    showWalletLoginFirst: true,
  },
};

/**
 * Privy and its sign-in window. Loaded by WalletSessionHost only when someone connects or is already signed in.
 * Memoised because every session it reports re-renders the host above it. Without that, Privy's answer
 * re-rendered Privy itself, round after round, until React gave up and the sign-in never opened.
 */
export default memo(function PrivyBridge(props: WalletBridgeProps) {
  return (
    <PrivyProvider appId={PRIVY_APP_ID} config={CONFIG}>
      <PrivyWalletSession {...props} />
    </PrivyProvider>
  );
});
