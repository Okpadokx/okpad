"use client";

import { PrivyProvider, type WalletListEntry } from "@privy-io/react-auth";
import { PrivyWalletSessionProvider } from "@/components/PrivyWalletSession";
import { WalletSessionProvider } from "@/components/WalletSession";
import { ReferralCapture } from "@/components/ReferralCapture";
import { PRIVY_APP_ID, xlayerMainnet } from "@/lib/privy";
import { ToastProvider } from "@/components/ToastProvider";
import { SearchShortcut } from "@/components/SearchShortcut";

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

export function AppProviders({ children }: { children: React.ReactNode }) {
  if (!PRIVY_APP_ID) {
    return (
      <WalletSessionProvider>
        <ToastProvider>
          <ReferralCapture />
          <SearchShortcut />
          {children}
        </ToastProvider>
      </WalletSessionProvider>
    );
  }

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
      <PrivyWalletSessionProvider>
        <ToastProvider>
          <ReferralCapture />
          <SearchShortcut />
          {children}
        </ToastProvider>
      </PrivyWalletSessionProvider>
    </PrivyProvider>
  );
}
