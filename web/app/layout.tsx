import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import { AppProviders } from "@/components/AppProviders";
import { APP_NAME, APP_SITE_URL } from "@/lib/config";
import "./globals.css";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const display = Space_Grotesk({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-display",
  display: "swap",
});

const serif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-serif",
  display: "swap",
});

const defaultDescription = "Launch and trade tokens on X Layer.";

export const metadata: Metadata = {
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
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `${APP_NAME} on X Layer` }],
  },
  twitter: {
    card: "summary_large_image",
    site: "@okpadfamily",
    creator: "@okpadfamily",
    title: `${APP_NAME} on X Layer`,
    description: defaultDescription,
    images: ["/og.jpg?v=151"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${display.variable} ${serif.variable}`}>
      <body className="bg-paper font-sans text-ink antialiased">
        <script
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
