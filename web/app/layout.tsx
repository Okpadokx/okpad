import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Instrument_Serif, Plus_Jakarta_Sans } from "next/font/google";
import { AppProviders } from "@/components/AppProviders";
import { APP_NAME, APP_SITE_URL } from "@/lib/config";
import { shareCardsEnabled, siteOgImageUrl } from "@/lib/shareCard";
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

export function generateMetadata(): Metadata {
  const image = siteOgImageUrl("home");
  const imageType = shareCardsEnabled() ? "image/png" : "image/jpeg";
  return {
    metadataBase: new URL(APP_SITE_URL),
    title: `${APP_NAME} on X Layer`,
    description: defaultDescription,
    alternates: { canonical: "/" },
    icons: {
      icon: [
        { url: "/icon.svg", type: "image/svg+xml" },
        { url: "/favicon.ico", sizes: "any" },
      ],
      shortcut: "/favicon.ico",
      apple: "/apple-icon.png",
    },
    openGraph: {
      title: `${APP_NAME} on X Layer`,
      description: defaultDescription,
      url: APP_SITE_URL,
      siteName: APP_NAME,
      type: "website",
      images: [{ url: image, width: 1200, height: 630, type: imageType, alt: `${APP_NAME} on X Layer` }],
    },
    twitter: {
      card: "summary_large_image",
      site: "@okpadfamily",
      creator: "@okpadfamily",
      title: `${APP_NAME} on X Layer`,
      description: defaultDescription,
      images: [image],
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
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable}`}>
      <body className="bg-paper font-sans text-ink antialiased">
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var p=location.pathname;var m=p.match(/^\\/token\\/(0x[a-fA-F0-9]{40})$/);if(m){window.__okpadTokenSnapshot=fetch("/api/token/"+m[1]+"?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("token");return r.json();});window.__okpadTokenSnapshot.catch(function(){});}else{window.__okpadLaunchSnapshot=fetch("/api/snapshot?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("snapshot");return r.json();});window.__okpadLaunchSnapshot.catch(function(){});}}catch(e){}})();',
          }}
        />
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
