import Link from "@/components/LocaleLink";
import { BPS_DENOMINATOR } from "@/lib/config";
import type { FeeSplitConfig, MetricsTotals } from "./types";
import { formatBpsPercent, formatUsdMetric } from "./formatters";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** Who gets the pool fee. With totals it shows the amounts, without them only the shares. */
export function FeeShares({ totals, split }: { totals: MetricsTotals | null; split: FeeSplitConfig }) {
  const { t } = useLocale();
  const rows = [
    { name: "Creators, or holders if the creator chose that", bps: split.creatorBps, amounts: totals ? [["to creators", totals.creatorUsd], ["to holders", totals.holderUsd]] as const : [] },
    { name: "Buying back and burning OKPad's own token", bps: split.buybackBps, amounts: totals ? [["set aside", totals.buybackUsd]] as const : [] },
    { name: "OKPad", bps: split.treasuryBps, amounts: totals ? [["received", totals.treasuryUsd]] as const : [] },
  ];
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby="fee-shares">
      <h2 id="fee-shares" className="font-display text-lg font-semibold tracking-tight text-ink">
        <T>Where the {v(formatBpsPercent(split.feeBps))} pool fee goes</T>
      </h2>
      <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute">
        {totals
          ? t`${formatUsdMetric(totals.feesUsd)} collected from the pools so far, including any token tax. Fees count here once they are collected, so they can be behind the trading volume.`
          : t("Every trade pays it, and the contract splits it the same way each time.")}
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
                    <span className="tabular text-ink">{formatUsdMetric(value)}</span> {label}
                  </span>
                ))}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-mute">
        {totals ? `OKPad also received ${formatUsdMetric(totals.launchFeesUsd)} in launch fees. ` : null}
        <Link href="/docs#fee-structure" className="rounded underline decoration-white/20 underline-offset-4 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta">
          <T>Read how fees work</T>
        </Link>
      </p>
    </section>
  );
}
