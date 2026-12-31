"use client";

import Link from "@/components/LocaleLink";
import { usePathname } from "next/navigation";
import { APP_NAME } from "@/lib/config";
import { useWalletSession } from "@/components/WalletSession";
import { WalletControls } from "@/components/WalletControls";
import { CommandJump } from "@/components/CommandJump";
import { ProfileButton } from "@/components/ProfileButton";
import { BrandMark } from "@/components/BrandMark";
import { SitePhoneNav } from "@/components/SitePhoneNav";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

const APP_NAV = [
  { href: "/?tab=explore", label: "Explore" },
  { href: "/?tab=launch", label: "Launch" },
  { href: "/?tab=trade", label: "Trade" },
  { href: "/?tab=earn", label: "Earn" },
  { href: "/?tab=burn", label: "Burn" },
] as const;

const MORE_NAV = [
  { href: "/analytics", label: "Analytics" },
  { href: "/leaderboard", label: "Leaderboard" },
] as const;

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";

/**
 * Header for every page except the home app. It has the same items, order and breakpoints as the
 * header in LaunchApp, with links in place of tab buttons. Change both together.
 */
export function SiteHeader({
  phoneBar = false,
}: {
  /** Name of the page. Not shown; kept so pages can say which one they are. */
  title?: string;
  /** The page brings its own bar at the bottom on phones, as the token page does. */
  phoneBar?: boolean;
}) {
  const { t } = useLocale();
  const wallet = useWalletSession();
  const pathname = usePathname();
  const wrongNetwork = Boolean(wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196);
  const current = (href: string) => (pathname === href ? ("page" as const) : undefined);
  const tone = (href: string) => (pathname === href ? "font-bold text-ink underline decoration-chrome decoration-2 underline-offset-[10px]" : "font-semibold text-[#C9CED6] hover:text-ink");
  const onDocs = pathname === "/docs";
  // The docs open in their own tab so a launch in progress is not lost. On the docs page the link stays here.
  const docsTab = onDocs ? {} : { target: "_blank", rel: "noopener noreferrer" };
  return (
    <>
      <a href="#main" className="skip-link">
        <T>Skip to the page</T>
      </a>
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-x-4 sm:px-4">
          <Link href="/" className={`flex shrink-0 items-center gap-2 rounded font-display text-sm font-semibold tracking-tight ${focus}`}>
            <BrandMark size={28} />
            {APP_NAME}
          </Link>
          <nav
            className="hidden min-w-0 items-center gap-0.5 md:order-last md:flex md:w-full xl:order-none xl:w-auto"
            aria-label={t("App sections")}
            data-testid="site-nav"
          >
            {APP_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-2.5 py-1.5 text-sm font-semibold text-[#C9CED6] transition-colors hover:bg-white/[0.04] hover:text-ink md:px-3 ${focus}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            {MORE_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current(item.href)}
                className={`hidden rounded-lg px-2 py-1.5 text-sm transition-colors lg:inline-flex ${tone(item.href)} ${focus}`}
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/docs"
              {...docsTab}
              aria-current={current("/docs")}
              aria-label={onDocs ? undefined : t("Docs (opens in a new tab)")}
              className={`hidden rounded-lg px-2 py-1.5 text-sm transition-colors lg:inline-flex ${tone("/docs")} ${focus}`}
            >
              {onDocs ? t("Docs") : t("Docs ↗")}
            </Link>
            <ProfileButton />
            <WalletControls />
          </div>
        </div>
        <CommandJump trigger={false} />
        {wrongNetwork ? (
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-sell sm:px-4" role="status">
            <T>Switch back to X Layer 196.</T>
            <button className={`rounded border border-line px-2 py-0.5 text-xs text-ink ${focus}`} onClick={() => wallet.switchMainnet()}>
              <T>Switch to 196</T>
            </button>
          </div>
        ) : null}
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-2 pb-1.5 text-xs sm:px-3 lg:hidden" aria-label={t("Quick links")}>
          <Link href="/?tab=burn" className={`rounded px-2 py-1.5 font-semibold text-[#C9CED6] hover:text-ink md:hidden ${focus}`}>
            <T>Burn</T>
          </Link>
          {MORE_NAV.map((item) => (
            <Link key={item.href} href={item.href} aria-current={current(item.href)} className={`rounded px-2 py-1.5 ${tone(item.href)} ${focus}`}>
              {item.label}
            </Link>
          ))}
          <Link href="/docs" {...docsTab} aria-current={current("/docs")} className={`rounded px-2 py-1.5 ${tone("/docs")} ${focus}`}>
            <T>Docs {v(onDocs ? null : <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>)}</T>
          </Link>
        </nav>
      </header>
      {phoneBar ? null : <SitePhoneNav />}
    </>
  );
}
