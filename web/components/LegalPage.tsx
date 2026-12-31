"use client";

import Link from "@/components/LocaleLink";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export type LegalSection = {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
};

export function LegalPage({
  title,
  updated,
  intro,
  sections,
  other,
}: {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
  other: { label: string; href: string };
}) {
  const { t, tx } = useLocale();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={tx(title)} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-6 sm:px-4 sm:py-10">
        <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <aside className="min-w-0 lg:sticky lg:top-28 lg:self-start">
            <p className="text-sm font-semibold text-ink"><T k="docs_DocsComponents.onThisPage" /></p>
            <nav aria-label={t("runtime.pageSections", { v0: tx(title) })} className="mt-3 border-l border-line">
              <ol className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:flex lg:flex-col">
                {sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="-ml-px flex gap-2 border-l border-transparent py-1.5 pl-3 text-sm text-mute transition-colors hover:border-cta hover:text-ink focus-visible:border-cta focus-visible:text-ink focus-visible:outline-none"
                    >
                      <span>{tx(section.title)}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
            <Link href={other.href} className="mt-5 inline-flex text-sm text-mute transition-colors hover:text-cta">
              {tx(other.label)}
            </Link>
          </aside>

          <article className="min-w-0 max-w-3xl">
            <h1 className="font-display text-[26px] font-semibold leading-tight sm:text-3xl tracking-tight text-ink">{tx(title)}</h1>
            <p className="mt-2 text-sm text-mute"><T k="LegalPage.lastUpdated" vars={{ v0: updated }} /></p>
            <p className="mt-5 text-[15px] leading-7 text-ink/90">{tx(intro)}</p>

            <div className="mt-8 flex flex-col divide-y divide-line border-t border-line">
              {sections.map((section) => (
                <section key={section.id} id={section.id} className="scroll-mt-24 py-6">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-ink">
                    {tx(section.title)}
                  </h2>
                  {section.paragraphs?.map((text) => (
                    <p key={tx(text)} className="mt-3 text-[15px] leading-7 text-mute">
                      {tx(text)}
                    </p>
                  ))}
                  {section.bullets ? (
                    <ul className="mt-3 list-disc space-y-2 pl-5 text-mute marker:text-mute/60">
                      {section.bullets.map((text) => (
                        <li key={tx(text)} className="text-[15px] leading-7">
                          {tx(text)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ))}
            </div>
          </article>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
