"use client";

import Link from "@/components/LocaleLink";
import { useWalletSession } from "@/components/WalletSession";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function ProfileButton() {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const mark = wallet.account ? wallet.account.slice(2, 4).toUpperCase() : null;
  return (
    <Link
      href="/profile"
      aria-label={tx(en.LaunchApp.profile)}
      className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ink bg-raised text-[10px] font-semibold tabular text-ink"
    >
      {mark ? (
        mark
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="5.5" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3.4 13c.6-2.4 2.3-3.6 4.6-3.6s4 1.2 4.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      )}
    </Link>
  );
}
