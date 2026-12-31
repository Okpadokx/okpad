"use client";

import Link from "@/components/LocaleLink";
import { useLocale } from "@/components/LocaleProvider";
import { ExampleArt } from "@/components/build/ExampleArt";
import { LAUNCH_SETUP_TITLES, setupRows, type ExampleCoin } from "@/lib/exampleCoins";
import { launchSetupHref } from "@/lib/launchSetup";

/** A made-up coin in the site's slab style. The plate always says Example, and there is nothing to trade. */
export function ExampleCard({ coin }: { coin: ExampleCoin }) {
  const { tx } = useLocale();
  const title = LAUNCH_SETUP_TITLES[coin.setup];
  const headingId = `example-${coin.setup}`;
  return (
    <li className="min-w-0">
      <article aria-labelledby={headingId} data-testid="example-card" className="flex h-full flex-col overflow-hidden rounded-[10px] border border-chrome/30 bg-card shadow-slab">
        <div className="slab-plate flex items-center justify-between gap-3 px-3.5 py-2 text-[13px] font-bold sm:px-4">
          <h3 id={headingId} className="min-w-0">
            {tx(title)}
          </h3>
          <span data-testid="example-label" className="shrink-0 rounded-[4px] bg-paper px-2 py-0.5 text-xs font-semibold text-ink">
            {tx("Example")}
          </span>
        </div>
        <ExampleArt id={coin.setup} className="block aspect-[16/11] w-full border-b border-line" />
        <div className="flex flex-1 flex-col px-3.5 pb-3.5 pt-3.5 sm:px-4 sm:pb-4">
          <p className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 font-display text-[19px] font-bold leading-6 tracking-tight text-ink">{coin.name}</span>
            <span className="shrink-0 text-[13px] text-mute">${coin.symbol}</span>
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-mute">{tx(coin.suits)}</p>
          <dl className="mb-4 mt-3.5 divide-y divide-hairline border-y border-hairline text-[13px]">
            {setupRows(coin.setup).map((row) => (
              <div key={row.term} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="shrink-0 text-mute">{tx(row.term)}</dt>
                <dd className="tabular min-w-0 text-right font-semibold text-ink">{tx(row.value)}</dd>
              </div>
            ))}
          </dl>
          <Link
            href={launchSetupHref(coin.setup)}
            prefetch={false}
            aria-label={tx("Use this setup") + ": " + tx(title)}
            className="mt-auto flex min-h-11 items-center justify-center rounded-md border border-chrome/40 px-4 font-display text-sm font-bold text-ink transition-colors hover:border-chrome hover:bg-chrome hover:text-cta-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
          >
            {tx("Use this setup")}
          </Link>
        </div>
      </article>
    </li>
  );
}
