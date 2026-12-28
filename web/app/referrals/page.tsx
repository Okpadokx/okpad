import { ReferralsPanel } from "@/components/ReferralsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export default function ReferralsPage() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Referrals" />
      <main className="mx-auto max-w-4xl px-3 py-6 sm:px-4 sm:py-8">
        <div className="mb-6">
          <p className="font-mono text-xs uppercase tracking-wider text-mute">Fee Sharing</p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-ink">Referrals</h1>
          <p className="mt-1 text-sm text-mute">
            Share your OKPad referral link and claim accrued ERC-20 and native OKB referral fees directly from the
            non-custodial ReferralVault.
          </p>
        </div>
        <ReferralsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
