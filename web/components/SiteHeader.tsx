"use client";

import Link from "next/link";
import { APP_NAME } from "@/lib/config";
import { useWalletSession } from "@/components/WalletSession";
import { WalletControls } from "@/components/WalletControls";
import { CommandJump } from "@/components/CommandJump";
import { ProfileButton } from "@/components/ProfileButton";
import { BrandMark } from "@/components/BrandMark";

const APP_NAV = [
  { href: "/?tab=explore", label: "Explore" },
  { href: "/?tab=launch", label: "Launch" },
  { href: "/?tab=trade", label: "Trade" },
  { href: "/?tab=earn", label: "Earn" },
] as const;

export function SiteHeader({ title }: { title?: string }) {
  const wallet = useWalletSession();
  return (
    <header className="sticky top-0 z-30 glass-bar border-b">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/" className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight">
            <BrandMark size={26} />
            {APP_NAME}
          </Link>
          {title ? <span className="hidden truncate text-xs text-mute sm:inline">{title}</span> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <CommandJump trigger={false} />
          <nav className="hidden items-center gap-0.5 md:flex" aria-label="App sections" data-testid="site-nav">
            {APP_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-lg px-2.5 py-1.5 text-sm text-mute transition-colors hover:text-ink md:px-3"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link href="/analytics" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex sm:text-sm">
            Analytics
          </Link>
          <Link href="/leaderboard" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex sm:text-sm">
            Leaderboard
          </Link>
          <Link href="/referrals" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute sm:inline-flex sm:text-sm">
            Referrals
          </Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer" aria-label="Docs (opens in a new tab)" className="hidden rounded px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex sm:text-sm">
            Docs ↗
          </Link>
          <ProfileButton />
          <WalletControls />
        </div>
      </div>
      <div
        className={`mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-mute sm:px-4 ${
          wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196 ? "" : "md:hidden"
        }`}
      >
        {wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196 ? (
          <span className="flex flex-wrap items-center gap-2 text-sell" role="status">
            Switch back to X Layer 196.
            <button className="rounded border border-line px-2 py-0.5 text-xs text-ink" onClick={() => wallet.switchMainnet()}>
              Switch to 196
            </button>
          </span>
        ) : null}
        <div className="flex flex-wrap gap-2 md:hidden" aria-label="Quick links">
          {APP_NAV.map((item) => (
            <Link key={item.href} href={item.href} className="rounded px-2 py-1 text-ink" data-testid="site-nav-mobile">
              {item.label}
            </Link>
          ))}
          <Link href="/?tab=burn" className="rounded border border-line px-2 py-1">
            Burn
          </Link>
          <Link href="/analytics" className="rounded border border-line px-2 py-1">
            Analytics
          </Link>
          <Link href="/leaderboard" className="rounded border border-line px-2 py-1">
            Leaderboard
          </Link>
          <Link href="/referrals" className="rounded border border-line px-2 py-1">
            Referrals
          </Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer" className="rounded border border-line px-2 py-1">
            Docs <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
