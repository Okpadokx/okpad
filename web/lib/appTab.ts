export const APP_TABS = ["explore", "launch", "trade", "earn", "burn"] as const;
export type AppTab = (typeof APP_TABS)[number];

export function isAppTab(value: unknown): value is AppTab {
  return typeof value === "string" && (APP_TABS as readonly string[]).includes(value);
}

/** The tab a home page address opens. */
export function tabFromSearch(search: string): AppTab {
  const tab = new URLSearchParams(search).get("tab");
  return isAppTab(tab) ? tab : "explore";
}

/** Address of a tab, so reloading, sharing and the back button keep it. */
export function tabHref(tab: AppTab): string {
  return tab === "explore" ? "/" : "/?tab=" + tab;
}

const TAB_TITLES: Record<AppTab, string> = {
  explore: "OKPad on X Layer",
  launch: "Launch a token | OKPad",
  trade: "Trade | OKPad",
  earn: "Earn | OKPad",
  burn: "Buyback and burn | OKPad",
};

export function tabTitle(tab: AppTab): string {
  return TAB_TITLES[tab];
}
