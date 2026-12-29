import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export type LegalSection = {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
};

export function LegalPage({
  eyebrow,
  title,
  updated,
  intro,
  sections,
  other,
}: {
  eyebrow: string;
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
  other: { label: string; href: string };
}) {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={title} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-6 sm:px-4 sm:py-10">
        <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-mute">On this page</p>
            <nav aria-label={`${title} sections`} className="mt-3 border-l border-line">
              <ol className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:flex lg:flex-col">
                {sections.map((section, index) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="-ml-px flex gap-2 border-l border-transparent py-1.5 pl-3 text-sm text-mute transition-colors hover:border-cta hover:text-ink"
                    >
                      <span className="shrink-0 font-mono text-xs text-mute/70">{String(index + 1).padStart(2, "0")}</span>
                      <span>{section.title}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
            <Link href={other.href} className="mt-5 inline-flex text-sm text-mute transition-colors hover:text-cta">
              {other.label} →
            </Link>
          </aside>

          <article className="min-w-0 max-w-3xl">
            <p className="font-mono text-xs uppercase tracking-wider text-cta">{eyebrow}</p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-2 font-mono text-xs text-mute">Last updated {updated}</p>
            <p className="mt-5 text-[15px] leading-7 text-ink/90">{intro}</p>

            <div className="mt-8 flex flex-col divide-y divide-line border-t border-line">
              {sections.map((section, index) => (
                <section key={section.id} id={section.id} className="scroll-mt-24 py-6">
                  <h2 className="flex items-baseline gap-3 font-display text-lg font-semibold tracking-tight text-ink">
                    <span className="font-mono text-xs text-cta">{String(index + 1).padStart(2, "0")}</span>
                    {section.title}
                  </h2>
                  {section.paragraphs?.map((text) => (
                    <p key={text} className="mt-3 text-[15px] leading-7 text-mute">
                      {text}
                    </p>
                  ))}
                  {section.bullets ? (
                    <ul className="mt-3 flex flex-col gap-2">
                      {section.bullets.map((text) => (
                        <li key={text} className="flex gap-3 text-[15px] leading-7 text-mute">
                          <span aria-hidden="true" className="mt-[13px] h-px w-3 shrink-0 bg-cta/70" />
                          <span>{text}</span>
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
