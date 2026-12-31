import { translateText } from "@/lib/i18n/messages";
import { localizedPath, requestLocale } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import "./docs.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  title: translateText(locale, `Docs | ${APP_NAME}`),
  description: translateText(locale, "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks."),
  alternates: { canonical: await localizedPath("/docs") },
  openGraph: {
    title: translateText(locale, `Docs | ${APP_NAME}`),
    description: translateText(locale, "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks."),
    url: "/docs",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, `Docs | ${APP_NAME}`) }],
  },
  twitter: {
    card: "summary_large_image",
    title: translateText(locale, `Docs | ${APP_NAME}`),
    description: translateText(locale, "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks."),
    images: ["/og.jpg?v=151"],
  },
  };
}

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
