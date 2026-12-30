import { translateText } from "@/lib/i18n/messages";
import { localizedPath, requestLocale } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  title: translateText(locale, `Profile | ${APP_NAME}`),
  description: translateText(locale, "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad."),
  alternates: { canonical: await localizedPath("/profile") },
  openGraph: {
    title: translateText(locale, `Profile | ${APP_NAME}`),
    description: translateText(locale, "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad."),
    url: "/profile",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, `Profile | ${APP_NAME}`) }],
  },
  twitter: {
    card: "summary_large_image",
    title: translateText(locale, `Profile | ${APP_NAME}`),
    description: translateText(locale, "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad."),
    images: ["/og.jpg?v=151"],
  },
  };
}

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
