"use client";

import { createContext, use, useCallback, useContext, useMemo, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { localizeHref, stripLocalePrefix, type Locale } from "@/lib/i18n/locale";
import { english, type Text } from "@/lib/i18n/text";

const LocaleContext = createContext<Text>(english);

let chinese: Promise<Text> | null = null;

/** Its own file, asked for only on /zh pages. If it can't be loaded the page falls back to English. */
function loadChinese(): Promise<Text> {
  chinese ??= import("@/messages/zh/client").then(
    ({ chinese: text }) => text,
    () => english,
  );
  return chinese;
}

function ChineseProvider({ children }: { children: ReactNode }) {
  // The server's Chinese page stays on screen until the text is here, so nothing flashes in English.
  return <LocaleContext.Provider value={use(loadChinese())}>{children}</LocaleContext.Provider>;
}

/** `locale` is the language of the address, from the root layout. Changing language is always a full page load. */
export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return locale === "zh-CN" ? <ChineseProvider>{children}</ChineseProvider> : <>{children}</>;
}

/** Text helpers in the language of the page. */
export function useLocale(): Text {
  return useContext(LocaleContext);
}

/** Points an internal address at the page's language. */
export function useLocalHref(): (href: string) => string {
  const { locale } = useContext(LocaleContext);
  return useCallback((href: string) => localizeHref(href, locale), [locale]);
}

/** The page's address without /zh, the same on the server and in the browser. */
export function usePagePath(): string {
  const pathname = usePathname();
  return useMemo(() => stripLocalePrefix(pathname ?? "/"), [pathname]);
}
