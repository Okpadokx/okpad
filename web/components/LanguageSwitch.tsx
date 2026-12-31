"use client";

import { usePathname } from "next/navigation";
import { CHINESE_SITE_ENABLED } from "@/lib/features";
import { rememberLocale, useLocale } from "@/components/LocaleProvider";
import { switchLocaleHref, type Locale } from "@/lib/i18n/locale";

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";

/**
 * Plain text language switch: English / 中文. A full page load, so the server renders the other
 * language and the saved choice is written before the next page is asked for.
 */
export function LanguageSwitch({ className = "" }: { className?: string }) {
  const { locale, t } = useLocale();
  const pathname = usePathname() ?? "/";

  const choose = (target: Locale) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    rememberLocale(target);
    const next = switchLocaleHref(pathname, window.location.search, window.location.hash, target);
    window.location.assign(next);
  };

  const item = (target: Locale, label: string, lang: string, title: string) =>
    locale === target ? (
      <span lang={lang} aria-current="true" className="font-semibold text-ink underline decoration-chrome decoration-2 underline-offset-[6px]">
        {label}
      </span>
    ) : (
      <a
        href={switchLocaleHref(pathname, "", "", target)}
        hrefLang={lang}
        lang={lang}
        title={title}
        onClick={choose(target)}
        className={`text-mute transition-colors hover:text-ink ${focus}`}
      >
        {label}
      </a>
    );

  if (!CHINESE_SITE_ENABLED) return null;

  return (
    <nav aria-label={t("lang.switchLabel")} className={`flex shrink-0 items-center gap-1.5 text-xs ${className}`} data-testid="language-switch">
      {item("en", t("lang.en"), "en", t("lang.toEn"))}
      <span aria-hidden="true" className="text-mute">/</span>
      {item("zh-CN", t("lang.zh"), "zh-CN", t("lang.toZh"))}
    </nav>
  );
}
