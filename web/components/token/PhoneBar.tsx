"use client";

import { useEffect, useState } from "react";
import Link from "@/components/LocaleLink";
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

/**
 * Phone bar on the token page: Buy and Sell above the same navigation the home page has. The buttons
 * step aside while the trade panel itself is on screen.
 */
export function PhoneBar({ panelId, onTrade, tradeBusy = false }: { panelId: string; onTrade: (side: "buy" | "sell") => void; tradeBusy?: boolean }) {
  const { tx } = useLocale();
  const [panelVisible, setPanelVisible] = useState(false);
  useEffect(() => {
    const panel = document.getElementById(panelId);
    if (!panel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setPanelVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: "0px 0px -35% 0px",
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panelId]);
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 glass-bar border-t md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      data-testid="mobile-trade-bar"
    >
      {panelVisible ? null : (
        <div className="grid grid-cols-2 gap-2 px-3 pt-2" role="group" aria-label={tx(en.token_PhoneBar.tradeThisToken)}>
          <button type="button" disabled={tradeBusy} onClick={() => onTrade("buy")} className="h-11 rounded-lg bg-cta text-sm font-semibold text-cta-ink active:opacity-80 disabled:opacity-50"><T k="token_PhoneBar.buy" /></button>
          <button type="button" disabled={tradeBusy} onClick={() => onTrade("sell")} className="h-11 rounded-lg bg-sell text-sm font-semibold text-paper active:opacity-80 disabled:opacity-50"><T k="token_PhoneBar.sell" /></button>
        </div>
      )}
      <nav className="grid grid-cols-5" aria-label={tx(en.LaunchApp.appSections)}>
        {TABS.map((tab) => (
          <Link key={tab.id} href={"/?tab=" + tab.id} className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-mute">
            <TabIcon id={tab.id} active={false} />
            {tx(tab.label)}
          </Link>
        ))}
        <Link href="/profile" className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-mute">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="6.2" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M3.8 14.4c.7-2.6 2.6-3.9 5.2-3.9s4.5 1.3 5.2 3.9" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          
          <T k="LaunchApp.profile" />
        </Link>
      </nav>
    </div>
  );
}
