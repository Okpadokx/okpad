"use client";

import { useMemo } from "react";
import type { AssetMetricRow } from "./types";
import { formatTokenAmount, formatUsdMetric, sortAssetsByFees } from "./formatters";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const cell = "px-3 py-3 text-right";

/** Fees by the coin they were paid in. Coins that never earned a fee are left out. */
export function AssetBreakdown({ assets }: { assets: AssetMetricRow[] }) {
  const { tx } = useLocale();
  const rows = useMemo(() => sortAssetsByFees(assets).filter((a) => Number(a.fees) > 0), [assets]);
  if (rows.length === 0) return null;
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby="fees-by-pair">
      <h2 id="fees-by-pair" className="font-display text-lg font-semibold tracking-tight text-ink"><T k="analytics_AssetBreakdown.feesByPair" /></h2>
      <p className="mt-1.5 text-sm text-mute"><T k="analytics_AssetBreakdown.feesArePaidInThe" /></p>
      <div className="mt-4 overflow-hidden rounded-xl border border-line bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-xs text-mute">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-normal"><T k="analytics_AssetBreakdown.pairedWith" /></th>
              <th scope="col" className="px-3 py-2 text-right font-normal"><T k="analytics_AssetBreakdown.feesCollected" /></th>
              <th scope="col" className="hidden px-3 py-2 text-right font-normal sm:table-cell"><T k="analytics_AssetBreakdown.waitingForBuybacks" /></th>
              <th scope="col" className="px-3 py-2 text-right font-normal"><T k="analytics_AssetBreakdown.inDollars" /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {rows.map((asset) => (
              <tr key={asset.symbol + asset.address}>
                <th scope="row" className="px-3 py-3 text-left font-medium text-ink">{asset.symbol}</th>
                <td className={cell + " tabular text-ink"}>{formatTokenAmount(asset.fees)}</td>
                <td className={cell + " tabular hidden text-mute sm:table-cell"}>{formatTokenAmount(asset.buybackReserve)}</td>
                <td className={cell + " tabular font-semibold text-ink"}>{asset.feesUsd === null ? tx(en.analytics_AssetBreakdown.noPrice) : formatUsdMetric(asset.feesUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
