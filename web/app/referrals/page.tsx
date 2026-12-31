import { localizedPath, requestLocale } from "@/lib/i18n/server";
import { translateText } from "@/lib/i18n/messages";
import { T } from "@/components/T";
import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { ReferralsPanel } from "@/components/ReferralsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  const title = translateText(locale, `Referrals | ${APP_NAME}`);
  const description = translateText(locale, "Referrals on OKPad are coming soon and not active yet.");
  return {
  title,
  description,
  alternates: { canonical: await localizedPath("/referrals") },
  openGraph: {
    title,
    description,
    url: "/referrals",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: title }],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/og.jpg?v=151"],
  },
  };
}

export default function ReferralsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="Referrals" />
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
        <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]"><T k="referrals_page.referrals" /></h1>
        <p className="mb-7 mt-2 max-w-prose text-sm leading-relaxed text-mute">
          <strong className="font-semibold text-ink">Referrals are coming soon and not active yet.</strong> Nothing is paid for inviting people
          right now. You can pick a code early if you like, but you don&apos;t need one to use OKPad.
        </p>
        <ReferralsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
