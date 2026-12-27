import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { WalletSessionProvider } from "@/components/WalletSession";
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

export const metadata: Metadata = {
  title: `${APP_NAME} on X Layer`,
  description: `${APP_NAME} launches tokens on X Layer into locked Uniswap V3 liquidity. Site ${"okpad.family"}. X ${"@okpadfamily"}. Fee split is 70% creator, 10% platform treasury, and 20% buyback-and-burn.`,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <head>
        <meta property="og:title" content={APP_NAME} />
        <meta property="og:image" content="/og.jpg" />
        <meta property="og:image:type" content="image/jpeg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
      </head>
      <body className="bg-paper font-sans text-ink antialiased">
        <WalletSessionProvider>{children}</WalletSessionProvider>
      </body>
    </html>
  );
}
