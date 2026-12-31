import { translateText } from "@/lib/i18n/messages";
import { requestLocale } from "@/lib/i18n/server";
import { localizedPath, serverText } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { ReferralsPanel } from "@/components/ReferralsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { T } from "@/components/T";
import { en } from "@/messages/en";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  title: translateText(locale, `Referrals | ${APP_NAME}`),
  description: translateText(locale, "Referrals on OKPad are coming soon and not active yet."),
  alternates: { canonical: await localizedPath("/referrals") },
  openGraph: {
    title: translateText(locale, `Referrals | ${APP_NAME}`),
    description: translateText(locale, "Referrals on OKPad are coming soon and not active yet."),
    url: "/referrals",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: translateText(locale, `Referrals | ${APP_NAME}`) }],
  },
  twitter: {
    card: "summary_large_image",
    title: translateText(locale, `Referrals | ${APP_NAME}`),
    description: translateText(locale, "Referrals on OKPad are coming soon and not active yet."),
    images: ["/og.jpg?v=151"],
  },
  };
}

export default async function ReferralsPage() {
  const { tx } = await serverText();
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title={tx(en.referrals_page.referrals)} />
      <main className="mx-auto max-w-3xl px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
        <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]"><T k="referrals_page.referrals" /></h1>
        <p className="mb-7 mt-2 max-w-prose text-sm leading-relaxed text-mute"><T k="referrals_page.referralsAreComingSoonAnd" parts={{ t0: <strong className="font-semibold text-ink">Referrals are coming soon and not active yet.</strong> }} /></p>
        <ReferralsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
