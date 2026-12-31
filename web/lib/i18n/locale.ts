/**
 * Site languages. English lives at the root (/docs), Simplified Chinese under /zh (/zh/docs).
 * Only the address decides the language: never the IP address, the browser's language or a saved choice.
 */
export type Locale = "en" | "zh-CN";

/** The visitor's last pick in the language switch. It only changes how the switch looks. */
export const LOCALE_STORAGE_KEY = "okpad_locale";

/** Set by middleware.ts, so server components know the language of the address. */
export const LOCALE_HEADER = "x-okpad-locale";

export const ZH_PREFIX = "/zh";

/** Language of an address as the browser shows it. */
export function localeFromPathname(pathname: string | null | undefined): Locale {
  return pathname === ZH_PREFIX || pathname?.startsWith(ZH_PREFIX + "/") ? "zh-CN" : "en";
}

/** The same address without /zh. */
export function stripLocalePrefix(pathname: string): string {
  return localeFromPathname(pathname) === "zh-CN" ? pathname.slice(ZH_PREFIX.length) || "/" : pathname;
}

const NOT_A_PAGE = /^\/(api|_next|i)\/|^\/[^/]+\.[a-z0-9]+$|^\/site-version$/;

/** Files, pictures and the API have one address for every language. */
export function isPagePath(pathname: string): boolean {
  return !NOT_A_PAGE.test(pathname);
}

/** An internal link written for English, pointed at the same page in the given language. */
export function localizeHref(href: string, locale: Locale): string {
  if (locale === "en" || !href.startsWith("/") || href.startsWith("//")) return href;
  const path = href.split(/[?#]/)[0]!;
  if (!isPagePath(path) || localeFromPathname(path) === "zh-CN") return href;
  return ZH_PREFIX + (path === "/" ? "" : path) + href.slice(path.length);
}

/** The page the visitor is on, in another language, with its query and hash. */
export function switchLocaleHref(pathname: string, rest: string, target: Locale): string {
  return localizeHref(stripLocalePrefix(pathname) + rest, target);
}
