import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import { AppProviders } from "@/components/AppProviders";
import { APP_NAME } from "@/lib/config";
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
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${APP_NAME} on X Layer`,
  description: `${APP_NAME} launches tokens on X Layer into locked Uniswap V3 liquidity. Site ${"okpad.family"}. X ${"@okpadfamily"}. Fee split is 70% creator, 10% platform treasury, and 20% buyback-and-burn.`,
  icons: { icon: "/okpad-logo.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${display.variable}`}>
      <head>
        <meta property="og:title" content={APP_NAME} />
        <meta property="og:image" content="/og.jpg" />
        <meta property="og:image:type" content="image/jpeg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
      </head>
      <body className="bg-paper font-sans text-ink antialiased">
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var p=location.pathname;var m=p.match(/^\\/token\\/(0x[a-fA-F0-9]{40})$/);if(m){window.__okpadTokenSnapshot=fetch("/api/token/"+m[1]+"?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("token");return r.json();});}else{window.__okpadLaunchSnapshot=fetch("/api/snapshot?chain=mainnet",{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("snapshot");return r.json();});}}catch(e){}})();',
          }}
        />
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
