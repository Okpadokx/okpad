export const APP_TABS = ["explore", "launch", "trade", "earn", "burn"] as const;
export type AppTab = (typeof APP_TABS)[number];

export function isAppTab(value: unknown): value is AppTab {
  return typeof value === "string" && (APP_TABS as readonly string[]).includes(value);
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
