/**
 * Site languages. English lives at the root (/docs); Simplified Chinese lives under /zh (/zh/docs).
 * The language is decided only by the address and by the visitor's own choice. Never by IP address
 * or by the browser's Accept-Language header.
 */

export const LOCALES = ["en", "zh-CN"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Saved choice. Read by middleware.ts on the next visit, and kept in localStorage as well. */
export const LOCALE_COOKIE = "okpad_locale";
export const LOCALE_STORAGE_KEY = "okpad_locale";

/** Request headers set by middleware.ts so server components know the language and the address shown. */
export const LOCALE_HEADER = "x-okpad-locale";
export const PATH_HEADER = "x-okpad-path";

export const ZH_PREFIX = "/zh";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Language of an address as the visitor sees it in the browser. */
export function localeFromPathname(pathname: string | null | undefined): Locale {
  if (!pathname) return DEFAULT_LOCALE;
  return pathname === ZH_PREFIX || pathname.startsWith(ZH_PREFIX + "/") ? "zh-CN" : "en";
}

/** The same address without the /zh prefix. */
export function stripLocalePrefix(pathname: string): string {
  if (pathname === ZH_PREFIX) return "/";
  if (pathname.startsWith(ZH_PREFIX + "/")) return pathname.slice(ZH_PREFIX.length) || "/";
  return pathname;
}

const NOT_A_PAGE = /^\/(api|_next|i)\/|^\/(site-version|favicon\.ico|icon\.svg|apple-icon\.png|og\.jpg|okpad-logo\.svg|robots\.txt|llms\.txt|sitemap\.xml)$/;

/** An internal link written for English, pointed at the same page in the given language. */
export function localizeHref(href: string, locale: Locale): string {
  if (locale === "en") return href;
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const pathOnly = href.split(/[?#]/)[0];
  if (NOT_A_PAGE.test(pathOnly)) return href;
  if (localeFromPathname(pathOnly) === "zh-CN") return href;
  if (href === "/") return ZH_PREFIX;
  if (href.startsWith("/?") || href.startsWith("/#")) return ZH_PREFIX + href.slice(1);
  return ZH_PREFIX + href;
}

/** The same page in another language, keeping the query string and hash. */
export function switchLocaleHref(pathname: string, search: string, hash: string, target: Locale): string {
  const base = stripLocalePrefix(pathname || "/");
  const path = target === "zh-CN" ? localizeHref(base, "zh-CN") : base;
  return path + (search || "") + (hash || "");
}
