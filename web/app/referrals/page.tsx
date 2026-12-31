import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { ReferralsPanel } from "@/components/ReferralsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { T, serverText } from "@/lib/i18n/server";

export const metadata: Metadata = {
  title: `Referrals | ${APP_NAME}`,
  description: "Referrals on OKPad are coming soon and not active yet.",
  alternates: { canonical: "/referrals" },
  openGraph: {
    title: `Referrals | ${APP_NAME}`,
    description: "Referrals on OKPad are coming soon and not active yet.",
    url: "/referrals",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Referrals | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Referrals | ${APP_NAME}`,
    description: "Referrals on OKPad are coming soon and not active yet.",
    images: ["/og.jpg?v=151"],
  },
};

export default function ReferralsPage() {
  const { t } = await serverText();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("Referrals")} />
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
        <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]"><T>Referrals</T></h1>
        <p className="mb-7 mt-2 max-w-prose text-sm leading-relaxed text-mute">
          <T><strong className="font-semibold text-ink">Referrals are coming soon and not active yet.</strong> Nothing is paid for inviting people
          right now. You can pick a code early if you like, but you don&apos;t need one to use OKPad.</T>
        </p>
        <ReferralsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
