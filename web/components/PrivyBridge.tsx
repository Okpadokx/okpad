"use client";

import { PrivyProvider, type WalletListEntry } from "@privy-io/react-auth";
import { PrivyWalletSession } from "@/components/PrivyWalletSession";
import type { WalletBridgeProps } from "@/components/WalletSession";
import { PRIVY_APP_ID, xlayerMainnet } from "@/lib/privy";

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

/** Privy and its sign-in window. Loaded by WalletSessionHost only when someone connects or is already signed in. */
export default function PrivyBridge(props: WalletBridgeProps) {
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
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
          landingHeader: "Connect to OKPad",
          showWalletLoginFirst: true,
        },
      }}
    >
      <PrivyWalletSession {...props} />
    </PrivyProvider>
  );
}
