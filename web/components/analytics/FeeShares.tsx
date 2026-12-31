import Link from "next/link";
import { BPS_DENOMINATOR } from "@/lib/config";
import type { FeeSplitConfig, MetricsTotals } from "./types";
import { formatBpsPercent, formatUsdMetric, treasuryReceivedUsd } from "./formatters";

const TREASURY_USE =
  "The treasury supports builders who launch on OKPad, including grants and boosts for promising projects, covers running costs such as servers, RPC, audits and keeper gas, and is used to grow the launchpad.";

/** Who gets the pool fee. With totals it shows the amounts, without them only the shares. */
export function FeeShares({ totals, split }: { totals: MetricsTotals | null; split: FeeSplitConfig }) {
  const treasuryTotal = totals ? treasuryReceivedUsd(totals.treasuryUsd, totals.launchFeesUsd) : null;
  const rows = [
    { name: "Creators, or holders if the creator chose that", bps: split.creatorBps, amounts: totals ? [["to creators", totals.creatorUsd], ["to holders", totals.holderUsd]] as const : [] },
    { name: "Buying back and burning OKPad's own token", bps: split.buybackBps, amounts: totals ? [["set aside", totals.buybackUsd]] as const : [] },
    { name: "OKPad treasury", bps: split.treasuryBps, amounts: totals ? [["received", treasuryTotal]] as const : [] },
  ];
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby="fee-shares">
      <h2 id="fee-shares" className="font-display text-lg font-semibold tracking-tight text-ink">
        Where the {formatBpsPercent(split.feeBps)} pool fee goes
      </h2>
      <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute">
        {totals
          ? `${formatUsdMetric(totals.feesUsd)} collected from the pools so far, including any token tax. Fees count here once they are collected, so they can be behind the trading volume.`
          : "Every trade pays it, and the contract splits it the same way each time."}
      </p>
      <dl className="mt-4 max-w-3xl divide-y divide-white/[0.06] border-y border-white/[0.06]">
        {rows.map((row) => (
          <div key={row.name} className="flex gap-3 py-3 text-sm">
            <dt className="flex min-w-0 flex-1 gap-3 text-ink">
              <span className="tabular w-10 shrink-0 font-semibold">{((row.bps / BPS_DENOMINATOR) * 100).toFixed(0)}%</span>
              <span className="min-w-0">
                {row.name}
                {row.name === "OKPad treasury" && totals ? (
                  <span className="mt-1 block text-xs leading-relaxed text-mute">
                    {formatUsdMetric(totals.treasuryUsd)} from the pool fee, {formatUsdMetric(totals.launchFeesUsd)} from launch fees
                  </span>
                ) : null}
              </span>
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
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-mute">{TREASURY_USE}</p>
      <p className="mt-2 text-sm text-mute">
        <Link href="/docs#fee-structure" className="rounded underline decoration-white/20 underline-offset-4 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta">
          Read how fees work
        </Link>
      </p>
    </section>
  );
}
