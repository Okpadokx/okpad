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

const MORE_NAV = [
  { href: "/analytics", label: "Analytics" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/referrals", label: "Referrals" },
] as const;

const quickLink = "shrink-0 rounded px-2 py-1.5 transition-colors hover:text-ink";

/**
 * Header for every page except the home app. The top row only holds what always fits next to the
 * wallet button; below the lg breakpoint the other links move to a second row.
 */
export function SiteHeader({
  title,
  phoneBar = false,
}: {
  title?: string;
  /** The page already shows the app sections in a bar at the bottom on phones. */
  phoneBar?: boolean;
}) {
  const wallet = useWalletSession();
  const wrongNetwork = Boolean(wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196);
  return (
    <header className="sticky top-0 z-30 glass-bar border-b">
      <div className="caution-rule" aria-hidden="true" />
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/" className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight">
            <BrandMark size={26} />
            {APP_NAME}
          </Link>
          {title ? <span className="hidden truncate text-xs text-mute sm:inline md:hidden">{title}</span> : null}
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
          <nav className="hidden items-center lg:flex" aria-label="More pages">
            {MORE_NAV.map((item) => (
              <Link key={item.href} href={item.href} className="rounded-lg px-2 py-1.5 text-sm text-mute transition-colors hover:text-ink">
                {item.label}
              </Link>
            ))}
            <Link
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs (opens in a new tab)"
              className="rounded-lg px-2 py-1.5 text-sm text-mute transition-colors hover:text-ink"
            >
              Docs ↗
            </Link>
          </nav>
          <ProfileButton />
          <WalletControls />
        </div>
      </div>
      {wrongNetwork ? (
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-sell sm:px-4" role="status">
          Switch back to X Layer 196.
          <button className="rounded border border-line px-2 py-0.5 text-xs text-ink" onClick={() => wallet.switchMainnet()}>
            Switch to 196
          </button>
        </div>
      ) : null}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-2 pb-1.5 text-xs text-mute sm:px-3 lg:hidden">
        <div className="flex flex-wrap gap-x-1 md:hidden" aria-label="Quick links">
          {(phoneBar ? [] : APP_NAV).map((item) => (
            <Link key={item.href} href={item.href} className={quickLink + " text-ink"} data-testid="site-nav-mobile">
              {item.label}
            </Link>
          ))}
          <Link href="/?tab=burn" className={quickLink}>
            Burn
          </Link>
        </div>
        {MORE_NAV.map((item) => (
          <Link key={item.href} href={item.href} className={quickLink}>
            {item.label}
          </Link>
        ))}
        <Link href="/docs" target="_blank" rel="noopener noreferrer" className={quickLink}>
          Docs <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>
        </Link>
      </div>
    </header>
  );
}
