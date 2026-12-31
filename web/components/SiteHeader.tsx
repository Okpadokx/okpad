"use client";

import Link from "@/components/LocaleLink";
import { usePathname } from "next/navigation";
import { stripLocalePrefix } from "@/lib/i18n/locale";
import { APP_NAME } from "@/lib/config";
import { useWalletSession } from "@/components/WalletSession";
import { WalletControls } from "@/components/WalletControls";
import { CommandJump } from "@/components/CommandJump";
import { ProfileButton } from "@/components/ProfileButton";
import { BrandMark } from "@/components/BrandMark";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { SitePhoneNav } from "@/components/SitePhoneNav";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const APP_NAV = [
  { href: "/?tab=explore", label: en.LaunchApp.explore },
  { href: "/?tab=launch", label: en.LaunchApp.launch },
  { href: "/?tab=trade", label: en.home_TokenTable.trade },
  { href: "/?tab=earn", label: en.LaunchApp.earn },
  { href: "/?tab=burn", label: en.LaunchApp.burn },
] as const;

const MORE_NAV = [
  { href: "/analytics", label: en.LaunchApp.analytics },
  { href: "/leaderboard", label: en.LaunchApp.leaderboard },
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
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const pathname = stripLocalePrefix(usePathname() ?? "/");
  const wrongNetwork = Boolean(wallet.account && wallet.walletChainId !== null && wallet.walletChainId !== 196);
  const current = (href: string) => (pathname === href ? ("page" as const) : undefined);
  const tone = (href: string) => (pathname === href ? "font-bold text-ink underline decoration-chrome decoration-2 underline-offset-[10px]" : "font-semibold text-[#C9CED6] hover:text-ink");
  const onDocs = pathname === "/docs";
  // The docs open in their own tab so a launch in progress is not lost. On the docs page the link stays here.
  const docsTab = onDocs ? {} : { target: "_blank", rel: "noopener noreferrer" };
  return (
    <>
      <a href="#main" className="skip-link">
        <T k="LaunchApp.skipToThePage" />
      </a>
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-x-4 sm:px-4">
          <Link href="/" className={`flex shrink-0 items-center gap-2 rounded font-display text-sm font-semibold tracking-tight ${focus}`}>
            <BrandMark size={28} />
            {APP_NAME}
          </Link>
          <nav
            className="hidden min-w-0 items-center gap-0.5 md:order-last md:flex md:w-full xl:order-none xl:w-auto"
            aria-label={tx(en.LaunchApp.appSections)}
            data-testid="site-nav"
          >
            {APP_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-2.5 py-1.5 text-sm font-semibold text-[#C9CED6] transition-colors hover:bg-white/[0.04] hover:text-ink md:px-3 ${focus}`}
              >
                {tx(item.label)}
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
                {tx(item.label)}
              </Link>
            ))}
            <Link
              href="/docs"
              {...docsTab}
              aria-current={current("/docs")}
              aria-label={onDocs ? undefined : tx(en.LaunchApp.docsOpensInANew)}
              className={`hidden rounded-lg px-2 py-1.5 text-sm transition-colors lg:inline-flex ${tone("/docs")} ${focus}`}
            >
              {onDocs ? tx(en.docs_page.docs) : tx(en.LaunchApp.docs)}
            </Link>
            <LanguageSwitch className="mr-1 hidden sm:flex" />
            <ProfileButton />
            <WalletControls />
          </div>
        </div>
        <CommandJump trigger={false} />
        {wrongNetwork ? (
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-sell sm:px-4" role="status"><T k="LaunchApp.switchBackToXLayer" parts={{ t0: <button className={`rounded border border-line px-2 py-0.5 text-xs text-ink ${focus}`} onClick={() => wallet.switchMainnet()}>Switch to 196</button> }} /></div>
        ) : null}
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-2 pb-1.5 text-xs sm:px-3 lg:hidden" aria-label={tx(en.LaunchApp.quickLinks)}>
          <LanguageSwitch className="px-2 py-1.5 sm:hidden" />
          <Link href="/?tab=burn" className={`rounded px-2 py-1.5 font-semibold text-[#C9CED6] hover:text-ink md:hidden ${focus}`}><T k="LaunchApp.burn" /></Link>
          {MORE_NAV.map((item) => (
            <Link key={item.href} href={item.href} aria-current={current(item.href)} className={`rounded px-2 py-1.5 ${tone(item.href)} ${focus}`}>
              {tx(item.label)}
            </Link>
          ))}
          <Link href="/docs" {...docsTab} aria-current={current("/docs")} className={`rounded px-2 py-1.5 ${tone("/docs")} ${focus}`}><T k="SiteHeader.docs" vars={{ v0: onDocs ? null : <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span> }} /></Link>
        </nav>
      </header>
      {phoneBar ? null : <SitePhoneNav />}
    </>
  );
}
