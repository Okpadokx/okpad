import { requestLocale } from "@/lib/i18n/server";
import { translateText } from "@/lib/i18n/messages";
import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { OwnerModerationPanel } from "@/components/OwnerModerationPanel";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
    title: translateText(locale, "Moderation · OKPad"),
    robots: { index: false, follow: false },
  };
}

export default async function ModeratePage() {
  const { tx } = await serverText();
  return (
    <div className="min-h-screen">
      <SiteHeader title={tx(en.moderate_page.moderation)} />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <h1 className="font-display text-2xl font-semibold text-white"><T k="moderate_page.tokenModeration" /></h1>
        <p className="mb-4 mt-1 text-sm text-mute"><T k="moderate_page.onlyTheOkpadOwnerWallet" /></p>
        <OwnerModerationPanel />
      </main>
    </div>
  );
}
