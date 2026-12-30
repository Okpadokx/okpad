"use client";

import { ReferralCapture } from "@/components/ReferralCapture";
import { SearchShortcut } from "@/components/SearchShortcut";
import { SiteNotice } from "@/components/SiteNotice";
import { ToastProvider } from "@/components/ToastProvider";
import { WalletSessionHost } from "@/components/WalletSessionHost";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <WalletSessionHost>
      <ToastProvider>
        <ReferralCapture />
        <SearchShortcut />
        <SiteNotice />
        {children}
      </ToastProvider>
    </WalletSessionHost>
  );
}
