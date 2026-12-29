"use client";

import { useMemo } from "react";
import { CHAINS } from "@/lib/chains";
import type { AssetMetricRow } from "./types";
import { formatTokenAmount, formatUsdMetric, shortenHash, sortAssetsByFees } from "./formatters";

export function AssetBreakdown({ assets }: { assets: AssetMetricRow[] }) {
  const sorted = useMemo(() => sortAssetsByFees(assets), [assets]);
  const explorer = CHAINS.mainnet.explorer;

  return (
    <section className="border-t border-line pt-7" aria-labelledby="asset-breakdown-heading">
      <div>
        <h2 id="asset-breakdown-heading" className="font-display text-lg font-semibold tracking-tight text-ink">
          Breakdown by Asset
        </h2>
        <p className="mt-1 text-xs text-mute">
          Cumulative fees, treasury share, and buyback reserve grouped by quote asset.
        </p>
      </div>

      {sorted.length === 0 ? (
        <div className="mt-4 border border-dashed border-white/[0.1] px-4 py-10 text-center">
          <p className="text-sm font-medium text-ink">No asset fees recorded yet</p>
          <p className="mt-1 text-xs text-mute">Fee balances per quote asset will appear once trading begins.</p>
        </div>
      ) : (
        <>
          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-line text-[11px] uppercase tracking-[0.12em] text-mute">
                <tr>
                  <th className="py-2.5 pr-4 font-medium">Asset</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Total Fees</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Treasury</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Buyback Reserve</th>
                  <th className="py-2.5 text-right font-medium">Fees (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sorted.map((asset) => (
                  <tr key={asset.symbol + "-" + asset.address} className="transition-colors hover:bg-white/[0.02]">
                    <td className="py-3 pr-4">
                      <div className="font-display text-sm font-semibold text-ink">{asset.symbol}</div>
                      {asset.address ? (
                        <a
                          href={explorer + "/address/" + asset.address}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[11px] text-mute transition-colors hover:text-[#00E38A]"
                        >
                          {shortenHash(asset.address)} ↗
                        </a>
                      ) : null}
                    </td>
                    <td className="tabular py-3 pr-4 text-right text-ink">
                      {formatTokenAmount(asset.fees)} <span className="text-xs text-mute">{asset.symbol}</span>
                    </td>
                    <td className="tabular py-3 pr-4 text-right text-mute">
                      {formatTokenAmount(asset.treasury)} <span className="text-xs">{asset.symbol}</span>
                    </td>
                    <td className="tabular py-3 pr-4 text-right text-mute">
                      {formatTokenAmount(asset.buybackReserve)} <span className="text-xs">{asset.symbol}</span>
                    </td>
                    <td className="tabular py-3 text-right font-semibold text-ink">
                      {formatUsdMetric(asset.feesUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="mt-4 divide-y divide-white/[0.06] border-y border-line md:hidden">
            {sorted.map((asset) => (
              <li key={asset.symbol + "-" + asset.address} className="py-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-sm font-semibold text-ink">{asset.symbol}</span>
                    {asset.address ? (
                      <a
                        href={explorer + "/address/" + asset.address}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-[11px] text-mute hover:text-[#00E38A]"
                      >
                        {shortenHash(asset.address)} ↗
                      </a>
                    ) : null}
                  </div>
                  <span className="tabular text-sm font-semibold text-ink">{formatUsdMetric(asset.feesUsd)}</span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-mute">Fees</div>
                    <div className="tabular mt-0.5 text-ink">{formatTokenAmount(asset.fees)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-mute">Treasury</div>
                    <div className="tabular mt-0.5 text-mute">{formatTokenAmount(asset.treasury)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-mute">Reserve</div>
                    <div className="tabular mt-0.5 text-mute">{formatTokenAmount(asset.buybackReserve)}</div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
