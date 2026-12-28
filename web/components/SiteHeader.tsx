"use client";

import Link from "next/link";
import { APP_NAME } from "@/lib/config";
import { CHAINS } from "@/lib/chains";
import { useWalletSession } from "@/components/WalletSession";
import { WalletControls } from "@/components/WalletControls";
import { CommandJump } from "@/components/CommandJump";
import { ProfileButton } from "@/components/ProfileButton";
import { BrandMark } from "@/components/BrandMark";
import { GithubStarButton } from "@/components/GithubStarButton";

export function SiteHeader({ title }: { title?: string }) {
  const wallet = useWalletSession();
  const chain = CHAINS[wallet.chainKey];
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/" className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight">
            <BrandMark size={26} />
            {APP_NAME}
          </Link>
          {title ? <span className="hidden truncate text-xs text-mute sm:inline">{title}</span> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label="Network"
            className="max-w-[5.5rem] rounded border border-line bg-card px-1.5 py-1.5 text-xs sm:max-w-none sm:px-2 sm:text-sm"
            value={wallet.chainKey}
            onChange={(e) => wallet.switchChain(e.target.value as "testnet" | "mainnet")}
          >
            <option value="testnet">Testnet 1952</option>
            <option value="mainnet">Mainnet 196</option>
          </select>
          <CommandJump />
          <Link href="/leaderboard" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute sm:inline-flex sm:text-sm">
            Leaderboard
          </Link>
          <Link href="/referrals" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute sm:inline-flex sm:text-sm">
            Referrals
          </Link>
          <Link href="/docs" className="hidden rounded border border-line px-2 py-1.5 text-xs text-mute sm:inline-flex sm:text-sm">
            Docs
          </Link>
          <GithubStarButton />
          <ProfileButton />
          <WalletControls />
        </div>
      </div>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-mute sm:px-4">
        <span className="hidden sm:inline">
          {chain.name} · chain {chain.id}
        </span>
        {wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196 ? (
          <span className="flex flex-wrap items-center gap-2 text-sell" role="status">
            Switch back to X Layer 196.
            <button className="rounded border border-line px-2 py-0.5 text-xs text-ink" onClick={() => wallet.switchMainnet()}>
              Switch to 196
            </button>
          </span>
        ) : null}
        <div className="flex flex-wrap gap-2 md:hidden" aria-label="Quick links">
          <Link href="/?tab=burn" className="rounded border border-line px-2 py-1">
            Burn
          </Link>
          <Link href="/leaderboard" className="rounded border border-line px-2 py-1">
            Leaderboard
          </Link>
          <Link href="/referrals" className="rounded border border-line px-2 py-1">
            Referrals
          </Link>
          <Link href="/docs" className="rounded border border-line px-2 py-1">
            Docs
          </Link>
        </div>
      </div>
    </header>
  );
}
