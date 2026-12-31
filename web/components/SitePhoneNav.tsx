"use client";

import Link from "@/components/LocaleLink";
import { usePathname } from "next/navigation";
import { TabIcon, type AppTab } from "@/components/TabIcon";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const TABS: { id: AppTab; label: string }[] = [
  { id: "explore", label: en.LaunchApp.explore },
  { id: "launch", label: en.LaunchApp.launch },
  { id: "trade", label: en.home_TokenTable.trade },
  { id: "earn", label: en.LaunchApp.earn },
];

const item = "flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cta";

/** The home page's phone bar for every other page. globals.css keeps the end of the page clear of it. */
export function SitePhoneNav() {
  const { tx } = useLocale();
  const onProfile = usePathname()?.startsWith("/profile") ?? false;
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 glass-bar border-t md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label={tx(en.LaunchApp.appSections)}
      data-site-phone-nav=""
    >
      <div className="grid grid-cols-5">
        {TABS.map((tab) => (
          <Link key={tab.id} href={`/?tab=${tab.id}`} className={`${item} text-mute`}>
            <TabIcon id={tab.id} active={false} />
            {tx(tab.label)}
          </Link>
        ))}
        <Link href="/profile" aria-current={onProfile ? "page" : undefined} className={`${item} ${onProfile ? "text-cta" : "text-mute"}`}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="6.2" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M3.8 14.4c.7-2.6 2.6-3.9 5.2-3.9s4.5 1.3 5.2 3.9" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          
          <T k="LaunchApp.profile" />
        </Link>
      </div>
    </nav>
  );
}
