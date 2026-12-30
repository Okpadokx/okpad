import { translateText } from "@/lib/i18n/messages";
import { localizedPath, requestLocale } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  title: translateText(locale, `Leaderboard | ${APP_NAME}`),
  description: translateText(locale, "The busiest tokens, creators and traders on OKPad over the last 24 hours."),
  alternates: { canonical: await localizedPath("/leaderboard") },
  openGraph: {
    title: translateText(locale, `Leaderboard | ${APP_NAME}`),
    description: translateText(locale, "The busiest tokens, creators and traders on OKPad over the last 24 hours."),
    url: "/leaderboard",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, `Leaderboard | ${APP_NAME}`) }],
  },
  twitter: {
    card: "summary_large_image",
    title: translateText(locale, `Leaderboard | ${APP_NAME}`),
    description: translateText(locale, "The busiest tokens, creators and traders on OKPad over the last 24 hours."),
    images: ["/og.jpg?v=151"],
  },
  };
}

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
