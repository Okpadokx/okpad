import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { ReferralsPanel } from "@/components/ReferralsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";


export const metadata: Metadata = {
  title: `Referrals | ${APP_NAME}`,
  description: "Share your referral link or custom code on OKPad. Earn a share of trading fees when friends trade on X Layer.",
  alternates: { canonical: "/referrals" },
  openGraph: {
    title: `Referrals | ${APP_NAME}`,
    description: "Share your referral link or custom code on OKPad. Earn a share of trading fees when friends trade on X Layer.",
    url: "/referrals",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Referrals | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Referrals | ${APP_NAME}`,
    description: "Share your referral link or custom code on OKPad. Earn a share of trading fees when friends trade on X Layer.",
    images: ["/og.jpg?v=151"],
  },
};

export default function ReferralsPage() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Referrals" />
      <main className="mx-auto max-w-4xl px-3 py-6 sm:px-4 sm:py-8">
        <div className="mb-6">
          <p className="font-mono text-xs uppercase tracking-wider text-mute">Fee Sharing</p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-ink">Referrals</h1>
          <p className="mt-1 text-sm text-mute">
            Share your link or custom code. When friends trade, you earn a share of their fees.
          </p>
        </div>
        <ReferralsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
