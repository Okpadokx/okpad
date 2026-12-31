export const APP_TABS = ["explore", "launch", "trade", "earn", "burn"] as const;
export type AppTab = (typeof APP_TABS)[number];

export function isAppTab(value: unknown): value is AppTab {
  return typeof value === "string" && (APP_TABS as readonly string[]).includes(value);
}

/** The tab a home page address opens. Old links used tab=earn; tab=claim opens the same section. */
export function tabFromSearch(search: string): AppTab {
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "claim") return "earn";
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
  earn: "Claim | OKPad",
  burn: "Buyback and burn | OKPad",
};

export function tabTitle(tab: AppTab): string {
  return TAB_TITLES[tab];
}

/** Old links used tab=earn. The claim page is the same section. */
export function appTabFromQuery(value: unknown): AppTab | null {
  if (value === "claim") return "earn";
  return isAppTab(value) ? value : null;
}

/** Address of a section. Claim has its own path so shared links stay short. */
export function appTabHref(tab: AppTab): string {
  if (tab === "explore") return "/";
  if (tab === "earn") return "/claim";
  return "/?tab=" + tab;
}

/** /earn keeps its query string and lands on /claim. */
export function claimRedirectPath(search: string): string {
  const query = search.startsWith("?") ? search.slice(1) : search;
  return query ? "/claim?" + query : "/claim";
}
