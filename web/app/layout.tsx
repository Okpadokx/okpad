import { translateText } from "@/lib/i18n/messages";
import { requestLocale } from "@/lib/i18n/server";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { CHINESE_SITE_ENABLED } from "@/lib/features";
import { Instrument_Serif, Plus_Jakarta_Sans } from "next/font/google";
import { AppProviders } from "@/components/AppProviders";
import { APP_NAME, APP_SITE_URL } from "@/lib/config";
import { LocaleProvider } from "@/components/LocaleProvider";
import { rememberRequestLocale } from "@/lib/i18n/server";
import { LOCALE_HEADER, PATH_HEADER, isLocale, stripLocalePrefix, localizeHref, type Locale } from "@/lib/i18n/locale";
import "./globals.css";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const serif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["italic"],
  variable: "--font-serif",
  display: "swap",
});

const defaultDescription = "Launch your own token on X Layer, or trade the ones other people made. Liquidity is locked from the first block.";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  metadataBase: new URL(APP_SITE_URL),
  title: translateText(locale, `${APP_NAME} on X Layer`),
  description: translateText(locale, defaultDescription),
  alternates: { canonical: new URL(localizeHref(stripLocalePrefix((await headers()).get(PATH_HEADER)?.split("?")[0] || "/"), locale), APP_SITE_URL).href },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: "/favicon.ico",
    apple: "/apple-icon.png",
  },
  openGraph: {
    title: translateText(locale, `${APP_NAME} on X Layer`),
    description: translateText(locale, defaultDescription),
    url: APP_SITE_URL,
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, `${APP_NAME} on X Layer`) }],
  },
  twitter: {
    card: "summary_large_image",
    site: "@okpadfamily",
    creator: "@okpadfamily",
    title: translateText(locale, `${APP_NAME} on X Layer`),
    description: translateText(locale, defaultDescription),
    images: ["/og.jpg?v=151"],
  },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#090a0c",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the nonce also makes every page render per request. A page built ahead of time could not
  // carry one, and its scripts would be blocked.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const localeHeader = requestHeaders.get(LOCALE_HEADER);
  const locale: Locale = isLocale(localeHeader) ? localeHeader : "en";
  rememberRequestLocale(locale);
  // The address as the visitor sees it, before middleware rewrote /zh away.
  const shownPath = requestHeaders.get(PATH_HEADER) ?? "/";
  const basePath = stripLocalePrefix(shownPath.split("?")[0] || "/");
  const site = APP_SITE_URL.replace(/\/$/, "");
  const enUrl = site + (basePath === "/" ? "/" : basePath);
  const zhUrl = site + localizeHref(basePath === "/" ? "/" : basePath, "zh-CN");
  return (
    <html lang={locale} className={`${sans.variable} ${serif.variable}`}>
      <body className="bg-paper font-sans text-ink antialiased">
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var p=location.pathname.replace(/^\\/zh(?=\\/|$)/,"")||"/";var m=p.match(/^\\/token\\/(0x[a-fA-F0-9]{40})$/);if(m){window.__okpadTokenSnapshot=fetch("/api/token/"+m[1]+"?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("token");return r.json();});window.__okpadTokenSnapshot.catch(function(){});}else{window.__okpadLaunchSnapshot=fetch("/api/snapshot?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("snapshot");return r.json();});window.__okpadLaunchSnapshot.catch(function(){});}}catch(e){}})();',
          }}
        />
        <link rel="alternate" hrefLang="en" href={enUrl} />
        {CHINESE_SITE_ENABLED ? <link rel="alternate" hrefLang="zh-CN" href={zhUrl} /> : null}
        <link rel="alternate" hrefLang="x-default" href={enUrl} />
        <LocaleProvider initialLocale={locale}>
          <AppProviders>{children}</AppProviders>
        </LocaleProvider>
      </body>
    </html>
  );
}
