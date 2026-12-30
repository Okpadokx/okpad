"use client";

import { ReferralCapture } from "@/components/ReferralCapture";
import { SearchShortcut } from "@/components/SearchShortcut";
import { ToastProvider } from "@/components/ToastProvider";
import { WalletSessionHost } from "@/components/WalletSessionHost";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <WalletSessionHost>
      <ToastProvider>
        <ReferralCapture />
        <SearchShortcut />
        {children}
      </ToastProvider>
    </WalletSessionHost>
  );
}
