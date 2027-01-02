"use client";

import { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import { usePathname } from "next/navigation";
import { CHINESE_SITE_ENABLED } from "@/lib/features";
import {
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  isLocale,
  localeFromPathname,
  localizeHref,
  type Locale,
} from "@/lib/i18n/locale";
import { translate, translateText, type MessageKey, type MessageVars, type Translate } from "@/lib/i18n/messages";

type LocaleContextValue = {
  locale: Locale;
  t: Translate;
  /** Translates a sentence that library code produced in English. */
  tx: (text: string) => string;
  href: (href: string) => string;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp("(?:^|; )" + LOCALE_COOKIE + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

export function rememberLocale(locale: Locale) {
  try {
    document.cookie = LOCALE_COOKIE + "=" + locale + "; path=/; max-age=31536000; samesite=lax";
  } catch {}
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {}
}

export function LocaleProvider({ initialLocale, children }: { initialLocale: Locale; children: React.ReactNode }) {
  const pathname = usePathname();
  // The address decides the language. On the server, the /zh rewrite makes usePathname() return the
  // path without /zh, so the language the server already worked out (initialLocale) is used there.
  // In the browser the address still starts with /zh.
  const locale = !CHINESE_SITE_ENABLED ? "en" : typeof window === "undefined" ? initialLocale : pathname ? localeFromPathname(pathname) : initialLocale;

  useEffect(() => {
    document.documentElement.lang = locale;
    if (!CHINESE_SITE_ENABLED) return;
    // A /zh address is itself a choice of Chinese, so remember it.
    if (locale === "zh-CN") {
      rememberLocale("zh-CN");
      return;
    }
    // Cookie cleared but the choice is still in localStorage: bring it back, then open the Chinese page.
    if (readCookie() === null) {
      let saved: string | null = null;
      try {
        saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      } catch {}
      if (saved === "zh-CN" && isLocale(saved)) {
        rememberLocale("zh-CN");
        const next = localizeHref(window.location.pathname, "zh-CN") + window.location.search + window.location.hash;
        window.location.replace(next);
      }
    }
  }, [locale]);

  const t = useCallback<Translate>((key: MessageKey, vars?: MessageVars) => translate(locale, key, vars), [locale]);
  const tx = useCallback((text: string) => translateText(locale, text), [locale]);
  const href = useCallback((h: string) => localizeHref(h, locale), [locale]);
  const value = useMemo(() => ({ locale, t, tx, href }), [locale, t, tx, href]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

const english: LocaleContextValue = {
  locale: "en",
  t: (key, vars) => translate("en", key, vars),
  tx: (text) => text,
  href: (h) => h,
};

/** Language of the current page. Outside the provider (tests, isolated renders) it is English. */
export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext) ?? english;
}
