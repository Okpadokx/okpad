"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { TabIcon, type AppTab } from "@/components/TabIcon";
import { appTabHref } from "@/lib/appTab";
import { chartCoveredByPhoneBar } from "@/lib/phoneBarChart";

const TABS: { id: AppTab; label: string }[] = [
  { id: "explore", label: "Explore" },
  { id: "launch", label: "Launch" },
  { id: "earn", label: "Claim" },
];

/**
 * Phone bar on the token page: Buy and Sell above the same navigation the home page has. The buttons
 * step aside while the trade panel itself is on screen. The whole bar steps aside while it would
 * cover the price chart.
 */
export function PhoneBar({ panelId, onTrade }: { panelId: string; onTrade: (side: "buy" | "sell") => void }) {
  const [panelVisible, setPanelVisible] = useState(false);
  // Hide on the first phone paint so the chart is never covered before the measure runs.
  const [chartCovered, setChartCovered] = useState(true);
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const panel = document.getElementById(panelId);
    if (!panel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setPanelVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: "0px 0px -35% 0px",
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panelId]);
  useEffect(() => {
    const update = () => {
      if (window.innerWidth >= 768) {
        setChartCovered(false);
        return;
      }
      const chart = document.querySelector('[data-testid="price-chart"]');
      const bar = barRef.current;
      if (!chart || !bar) {
        setChartCovered(false);
        return;
      }
      const rect = chart.getBoundingClientRect();
      setChartCovered(chartCoveredByPhoneBar(rect, window.innerHeight, bar.getBoundingClientRect().height));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [panelVisible]);
  return (
    <div
      ref={barRef}
      className={`fixed inset-x-0 bottom-0 z-40 glass-bar border-t md:hidden ${chartCovered ? "pointer-events-none translate-y-full" : ""}`}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      data-testid="mobile-trade-bar"
      data-chart-covered={chartCovered ? "true" : "false"}
      aria-hidden={chartCovered}
    >
      {panelVisible ? null : (
        <div className="grid grid-cols-2 gap-2 px-3 pt-2" role="group" aria-label="Trade this token">
          <button type="button" onClick={() => onTrade("buy")} className="h-11 rounded-lg bg-cta text-sm font-semibold text-cta-ink active:opacity-80">
            Buy
          </button>
          <button type="button" onClick={() => onTrade("sell")} className="h-11 rounded-lg bg-sell text-sm font-semibold text-paper active:opacity-80">
            Sell
          </button>
        </div>
      )}
      <nav className="grid grid-cols-4" aria-label="App sections">
        {TABS.map((tab) => (
          <Link key={tab.id} href={appTabHref(tab.id)} className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-mute">
            <TabIcon id={tab.id} active={false} />
            {tab.label}
          </Link>
        ))}
        <Link href="/profile" className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-mute">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="6.2" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M3.8 14.4c.7-2.6 2.6-3.9 5.2-3.9s4.5 1.3 5.2 3.9" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          Profile
        </Link>
      </nav>
    </div>
  );
}
