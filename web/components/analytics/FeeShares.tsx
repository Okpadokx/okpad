"use client";

import Link from "@/components/LocaleLink";
import { BPS_DENOMINATOR } from "@/lib/config";
import type { FeeSplitConfig, MetricsTotals } from "./types";
import { formatBpsPercent, formatUsdMetric } from "./formatters";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Who gets the pool fee. With totals it shows the amounts, without them only the shares. */
export function FeeShares({ totals, split }: { totals: MetricsTotals | null; split: FeeSplitConfig }) {
  const { tx } = useLocale();
  const rows = [
    { name: en.analytics_FeeShares.creatorsOrHoldersIfThe, bps: split.creatorBps, amounts: totals ? [[en.analytics_FeeShares.toCreators, totals.creatorUsd], [en.analytics_FeeShares.toHolders, totals.holderUsd]] as const : [] },
    { name: en.analytics_FeeShares.buyingBackAndBurningOkpad, bps: split.buybackBps, amounts: totals ? [[en.analytics_FeeShares.setAside, totals.buybackUsd]] as const : [] },
    { name: en.SiteFooter.okpad, bps: split.treasuryBps, amounts: totals ? [["received", totals.treasuryUsd]] as const : [] },
  ];
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby="fee-shares">
      <h2 id="fee-shares" className="font-display text-lg font-semibold tracking-tight text-ink"><T k="analytics_FeeShares.whereThePoolFeeGoes" vars={{ v0: formatBpsPercent(split.feeBps) }} /></h2>
      <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute">
        {totals
          ? tx(`${formatUsdMetric(totals.feesUsd)} collected from the pools so far, including any token tax. Fees count here once they are collected, so they can be behind the trading volume.`)
          : tx(en.analytics_FeeShares.everyTradePaysItAnd)}
      </p>
      <dl className="mt-4 max-w-3xl divide-y divide-white/[0.06] border-y border-white/[0.06]">
        {rows.map((row) => (
          <div key={row.name} className="flex gap-3 py-3 text-sm">
            <dt className="flex min-w-0 flex-1 gap-3 text-ink">
              <span className="tabular w-10 shrink-0 font-semibold">{((row.bps / BPS_DENOMINATOR) * 100).toFixed(0)}%</span>
              <span className="min-w-0">{row.name}</span>
            </dt>
            {row.amounts.length > 0 ? (
              <dd className="shrink-0 text-right text-mute">
                {row.amounts.map(([label, value]) => (
                  <span key={label} className="block">
                    <span className="tabular text-ink">{formatUsdMetric(value)}</span> {tx(label)}
                  </span>
                ))}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-mute">
        {totals ? tx(`OKPad also received ${formatUsdMetric(totals.launchFeesUsd)} in launch fees. `) : null}
        <Link href="/docs#fee-structure" className="rounded underline decoration-white/20 underline-offset-4 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta"><T k="analytics_FeeShares.readHowFeesWork" /></Link>
      </p>
    </section>
  );
}
