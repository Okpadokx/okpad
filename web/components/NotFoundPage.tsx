"use client";

import Link from "@/components/LocaleLink";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

/** Shown with a real 404 status when an address or page doesn't exist. */
export function NotFoundPage({ title, children }: { title: string; children: React.ReactNode }) {
  const { tx } = useLocale();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader />
      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-14 sm:py-20" data-testid="not-found">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">{tx(title)}</h1>
        <div className="mt-3 text-base leading-relaxed text-mute">{children}</div>
        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <Link href="/" className="rounded-lg bg-cta px-4 py-2.5 font-semibold text-cta-ink transition-colors hover:bg-cta-hover"><T k="NotFoundPage.browseTokens" /></Link>
          <Link href="/?tab=launch" className="text-mute underline decoration-white/25 underline-offset-4 transition-colors hover:text-ink"><T k="NotFoundPage.launchAToken" /></Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
