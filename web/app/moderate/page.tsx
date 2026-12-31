import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { OwnerModerationPanel } from "@/components/OwnerModerationPanel";

export const metadata: Metadata = {
  title: "Moderation · OKPad",
  robots: { index: false, follow: false },
};

export default function ModeratePage() {
  return (
    <div className="min-h-screen">
      <a href="#main" className="skip-link">
        Skip to the page
      </a>
      <SiteHeader title="Moderation" />
      <main id="main" className="mx-auto max-w-3xl px-4 py-6">
        <h1 className="font-display text-2xl font-semibold text-white">Token moderation</h1>
        <p className="mb-4 mt-1 text-sm text-mute">Only the OKPad owner wallet can load reports, hide tokens, show a site notice or pause launching and buying on this website.</p>
        <OwnerModerationPanel />
      </main>
    </div>
  );
}
