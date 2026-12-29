"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { parseMetricsResponse, type MetricsResponse } from "./types";
import {
  computeProtocolRevenue,
  formatBpsPercent,
  formatCount,
  formatTimestamp,
  formatUsdDelta,
  formatUsdMetric,
} from "./formatters";
import { DailyChart } from "./DailyChart";
import { BuybackSection } from "./BuybackSection";
import { AssetBreakdown } from "./AssetBreakdown";

function LoadingSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading revenue analytics">
      <div className="grid grid-cols-2 gap-px border border-line bg-white/[0.08] lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-[#06080B] p-4 sm:p-5">
            <div className="h-3 w-24 animate-pulse bg-white/[0.06]" />
            <div className="mt-3 h-7 w-32 animate-pulse bg-white/[0.08]" />
            <div className="mt-2 h-3 w-28 animate-pulse bg-white/[0.05]" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-px border border-line bg-white/[0.08] sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="bg-[#06080B] p-4">
            <div className="h-3 w-20 animate-pulse bg-white/[0.06]" />
            <div className="mt-3 h-6 w-24 animate-pulse bg-white/[0.08]" />
          </div>
        ))}
      </div>
      <div className="border-t border-line pt-7">
        <div className="h-5 w-36 animate-pulse bg-white/[0.08]" />
        <div className="mt-4 h-[200px] w-full animate-pulse bg-white/[0.04]" />
      </div>
    </div>
  );
}

export function AnalyticsView() {
  const [data, setData] = useState<MetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMetrics = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const response = await fetch("/api/metrics", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Metrics endpoint returned " + response.status);
      }
      const json: unknown = await response.json();
      setData(parseMetricsResponse(json));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load protocol metrics.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMetrics(false);
  }, [loadMetrics]);

  const totalRevenue = useMemo(() => (data ? computeProtocolRevenue(data.totals) : null), [data]);
  const revenue24h = useMemo(() => (data ? computeProtocolRevenue(data.last24h) : null), [data]);

  const splitTotalBps = data
    ? data.split.creatorBps + data.split.buybackBps + data.split.treasuryBps || 10_000
    : 10_000;
  const creatorPct = data ? (data.split.creatorBps / splitTotalBps) * 100 : 70;
  const buybackPct = data ? (data.split.buybackBps / splitTotalBps) * 100 : 20;
  const treasuryPct = data ? (data.split.treasuryBps / splitTotalBps) * 100 : 10;

  return (
    <main className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <div className="flex flex-col justify-between gap-3 border-b border-line pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            Revenue &amp; Analytics
          </h1>
          <p className="mt-1 text-sm text-mute">
            Protocol revenue, trading volume, fee splits, and buyback burns on X Layer.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {data?.updatedAt ? (
            <span className="font-mono text-xs text-mute">Updated {formatTimestamp(data.updatedAt)}</span>
          ) : null}
          <button
            type="button"
            onClick={() => void loadMetrics(true)}
            disabled={loading || refreshing}
            className="border border-line px-3 py-1.5 text-xs font-medium text-mute transition-colors hover:border-white/25 hover:text-ink disabled:opacity-50"
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <div className="mt-6 space-y-8">
        {loading && !data ? (
          <LoadingSkeleton />
        ) : error && !data ? (
          <div className="border border-line bg-[#090C11] px-5 py-8 text-center" role="alert">
            <p className="font-display text-base font-semibold text-ink">Unable to load analytics</p>
            <p className="mt-1 text-xs text-mute">{error}</p>
            <button
              type="button"
              onClick={() => void loadMetrics(false)}
              className="mt-4 bg-[#00E38A] px-4 py-2 text-xs font-semibold text-[#05070B] transition-colors hover:bg-[#00CC7A]"
            >
              Try again
            </button>
          </div>
        ) : data ? (
          <>
            {error ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border border-line bg-[#090C11] px-4 py-2.5 text-xs text-mute" role="status">
                <span>Refresh failed ({error}). Showing last loaded snapshot.</span>
                <button
                  type="button"
                  onClick={() => void loadMetrics(true)}
                  className="font-medium text-ink underline underline-offset-4 hover:text-[#00E38A]"
                >
                  Retry
                </button>
              </div>
            ) : null}

            {data.coverage && !data.coverage.complete ? (
              <div
                role="status"
                className="border border-amber-400/30 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-200"
              >
                <p className="font-medium text-amber-100">
                  Partial history ({data.coverage.percentScanned.toFixed(1)}% of blocks scanned)
                </p>
                <p className="mt-1 leading-relaxed text-amber-200/85">
                  {data.coverage.note ??
                    `Showing metrics for blocks ${data.coverage.fromBlock}–${data.coverage.toBlock} of ${data.coverage.deployBlock}–${data.coverage.latestBlock}. Totals below reflect the scanned range only and continue backfilling on refresh.`}
                </p>
              </div>
            ) : null}

            <section aria-label="Headline totals">
              <div className="grid grid-cols-2 gap-px border border-line bg-white/[0.08] lg:grid-cols-4">
                <div className="bg-[#06080B] p-4 sm:p-5">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">
                    {data.coverage && !data.coverage.complete ? "Revenue (Partial)" : "Total Revenue"}
                  </div>
                  <div className="tabular mt-2 font-display text-2xl font-semibold tracking-tight text-[#00E38A] sm:text-3xl">
                    {formatUsdMetric(totalRevenue)}
                  </div>
                  <div className="tabular mt-1.5 text-xs text-mute">{formatUsdDelta(revenue24h)}</div>
                </div>

                <div className="bg-[#06080B] p-4 sm:p-5">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">
                    {data.coverage && !data.coverage.complete ? "Volume (Partial)" : "Total Volume"}
                  </div>
                  <div className="tabular mt-2 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                    {formatUsdMetric(data.totals.volumeUsd, true)}
                  </div>
                  <div className="tabular mt-1.5 text-xs text-mute">
                    {formatUsdDelta(data.last24h.volumeUsd)} · {formatCount(data.totals.trades)} trades
                  </div>
                </div>

                <div className="bg-[#06080B] p-4 sm:p-5">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">
                    {data.coverage && !data.coverage.complete ? "Trading Fees (Partial)" : "Total Trading Fees"}
                  </div>
                  <div className="tabular mt-2 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                    {formatUsdMetric(data.totals.feesUsd)}
                  </div>
                  <div className="tabular mt-1.5 text-xs text-mute">
                    {formatUsdDelta(data.last24h.feesUsd)} · {formatBpsPercent(data.split.feeBps)} fee
                  </div>
                </div>

                <div className="bg-[#06080B] p-4 sm:p-5">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Launches</div>
                  <div className="tabular mt-2 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                    {formatCount(data.totals.launches)}
                  </div>
                  <div className="tabular mt-1.5 text-xs text-mute">
                    +{formatCount(data.last24h.launches)} in 24h · {formatCount(data.last24h.trades)} trades (24h)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-px border-x border-b border-line bg-white/[0.08] sm:grid-cols-3 lg:grid-cols-5">
                <div className="bg-[#06080B] p-4">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Treasury</div>
                  <div className="tabular mt-1.5 text-lg font-semibold text-ink">
                    {formatUsdMetric(data.totals.treasuryUsd)}
                  </div>
                  <div className="tabular mt-1 text-[11px] text-mute">
                    {formatUsdDelta(data.last24h.treasuryUsd)}
                  </div>
                </div>

                <div className="bg-[#06080B] p-4">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Buyback Allocation</div>
                  <div className="tabular mt-1.5 text-lg font-semibold text-ink">
                    {formatUsdMetric(data.totals.buybackUsd)}
                  </div>
                  <div className="tabular mt-1 text-[11px] text-mute">
                    {formatUsdDelta(data.last24h.buybackUsd)}
                  </div>
                </div>

                <div className="bg-[#06080B] p-4">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Creator Earnings</div>
                  <div className="tabular mt-1.5 text-lg font-semibold text-ink">
                    {formatUsdMetric(data.totals.creatorUsd)}
                  </div>
                  <div className="tabular mt-1 text-[11px] text-mute">
                    {formatUsdDelta(data.last24h.creatorUsd)}
                  </div>
                </div>

                <div className="bg-[#06080B] p-4">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Holder Earnings</div>
                  <div className="tabular mt-1.5 text-lg font-semibold text-ink">
                    {formatUsdMetric(data.totals.holderUsd)}
                  </div>
                  <div className="tabular mt-1 text-[11px] text-mute">
                    {formatUsdDelta(data.last24h.holderUsd)}
                  </div>
                </div>

                <div className="col-span-2 bg-[#06080B] p-4 sm:col-span-1">
                  <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Launch Fees</div>
                  <div className="tabular mt-1.5 text-lg font-semibold text-ink">
                    {formatUsdMetric(data.totals.launchFeesUsd)}
                  </div>
                  <div className="tabular mt-1 text-[11px] text-mute">
                    {formatUsdDelta(data.last24h.launchFeesUsd)}
                  </div>
                </div>
              </div>

              <div className="mt-4">
                <div className="flex h-1.5 w-full overflow-hidden bg-white/[0.06]" aria-hidden="true">
                  <div style={{ width: creatorPct + "%" }} className="bg-white/45" />
                  <div style={{ width: buybackPct + "%" }} className="bg-[#00E38A]" />
                  <div style={{ width: treasuryPct + "%" }} className="bg-white/85" />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs text-mute">
                  <span>
                    Pool fee: <strong className="tabular font-medium text-ink">{formatBpsPercent(data.split.feeBps)}</strong>
                  </span>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px]">
                    <span>Creators / Holders {formatBpsPercent(data.split.creatorBps)}</span>
                    <span className="text-[#00E38A]">Buyback &amp; Burn {formatBpsPercent(data.split.buybackBps)}</span>
                    <span className="text-ink">Treasury {formatBpsPercent(data.split.treasuryBps)}</span>
                  </div>
                </div>
              </div>
            </section>

            <DailyChart daily={data.daily} />
            <BuybackSection buyback={data.buyback} />
            <AssetBreakdown assets={data.byAsset} />
          </>
        ) : null}
      </div>
    </main>
  );
}
