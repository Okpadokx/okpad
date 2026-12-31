import { translateText } from "@/lib/i18n/messages";
import { localizedPath, requestLocale } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  title: translateText(locale, "Analytics | " + APP_NAME),
  description: translateText(locale, "Trading volume, launches and fees on OKPad, counted from X Layer."),
  alternates: { canonical: await localizedPath("/analytics") },
  openGraph: {
    title: translateText(locale, "Analytics | " + APP_NAME),
    description: translateText(locale, "Trading volume, launches and fees on OKPad, counted from X Layer."),
    url: "/analytics",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, "Analytics | " + APP_NAME) }],
  },
  twitter: {
    card: "summary_large_image",
    title: translateText(locale, "Analytics | " + APP_NAME),
    description: translateText(locale, "Trading volume, launches and fees on OKPad, counted from X Layer."),
    images: ["/og.jpg?v=151"],
  },
  };
}

export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
