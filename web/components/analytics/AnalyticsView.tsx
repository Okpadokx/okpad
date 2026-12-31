"use client";

import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { explorerAddressUrl } from "@/lib/chains";
import { ALL_SUITES, V1_5_SUITE } from "@/lib/suites";
import { AssetBreakdown } from "./AssetBreakdown";
import { BuybackSection } from "./BuybackSection";
import { DailyChart } from "./DailyChart";
import { FeeShares } from "./FeeShares";
import { formatCount, formatTimestamp, formatUsdMetric, hasActivity, sumUsd } from "./formatters";
import { parseMetricsResponse, type MetricsCoverage, type MetricsResponse } from "./types";

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";
const quietButton = `h-9 rounded-lg border border-line px-3 text-sm text-ink transition-colors hover:border-white/25 disabled:opacity-50 ${focus}`;
const textLink = `rounded underline decoration-white/20 underline-offset-4 hover:decoration-white/60 ${focus}`;

/** The page names every set of contracts the numbers cover, oldest first. */
const CONTRACTS = [...ALL_SUITES].reverse().map((suite) => ({
  factory: suite.factory,
  name: suite.factory.toLowerCase() === V1_5_SUITE.factory.toLowerCase() ? "V1.5" : "current",
}));
const FIRST_BLOCK = ALL_SUITES.reduce((first, suite) => (suite.deployBlock < first ? suite.deployBlock : first), ALL_SUITES[0].deployBlock);

export function AnalyticsView() {
  const [data, setData] = useState<MetricsResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch("/api/metrics", { cache: "no-store" });
      if (!response.ok) throw new Error("metrics " + response.status);
      setData(parseMetricsResponse(await response.json()));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">Analytics</h1>
          <p className="mt-2 text-sm leading-relaxed text-mute" data-testid="analytics-scope">
            Everything launched and traded on OKPad&apos;s{" "}
            {CONTRACTS.map(({ factory, name }, i) => (
              <Fragment key={factory}>
                {i > 0 ? " and " : null}
                <a className={"text-ink " + textLink} href={explorerAddressUrl("mainnet", factory)} target="_blank" rel="noopener noreferrer">
                  {name}
                </a>
              </Fragment>
            ))}{" "}
            contracts since they went live at block {Number(FIRST_BLOCK).toLocaleString("en-US")}. Read from X Layer. OKPad&apos;s own test tokens
            are left out.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {data?.updatedAt ? <span className="text-xs text-mute">Updated {formatTimestamp(data.updatedAt)}</span> : null}
          <button type="button" onClick={() => void load()} disabled={busy} className={quietButton}>
            {busy ? "Loading" : "Refresh"}
          </button>
        </div>
      </div>

      {!data && busy ? (
        <Loading />
      ) : !data ? (
        <Notice title="The numbers didn't load">
          <p role="alert">OKPad couldn&apos;t read them from X Layer just now. Your tokens and funds are not affected.</p>
          <button type="button" onClick={() => void load()} className={quietButton + " mt-4"}>
            Try again
          </button>
        </Notice>
      ) : (
        <div className={busy ? "opacity-60 transition-opacity" : ""}>
          {failed ? (
            <p role="status" className="mt-5 text-sm text-mute">
              The refresh didn&apos;t work, so these are the numbers from {formatTimestamp(data.updatedAt)}.
            </p>
          ) : null}
          {hasActivity(data) ? <Filled data={data} /> : <Quiet data={data} />}
        </div>
      )}
    </main>
  );
}

function Filled({ data }: { data: MetricsResponse }) {
  const { totals, last24h } = data;
  const partial = data.coverage && !data.coverage.complete ? data.coverage : null;
  const paid = sumUsd(totals.creatorUsd, totals.holderUsd);
  return (
    <>
      {partial ? (
        <p role="status" className="mt-5 text-sm text-ink" data-testid="analytics-partial">
          {partialText(partial)}
        </p>
      ) : null}
      <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-6 sm:mt-8 lg:grid-cols-[1.5fr_1fr_1fr_1fr] lg:items-end" data-testid="analytics-totals">
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <dt className="text-[13px] text-mute">Traded in total</dt>
          <dd className="mt-1 font-display text-4xl font-semibold leading-none tracking-tight text-ink sm:text-5xl">
            {formatUsdMetric(totals.volumeUsd, true)}
          </dd>
          <dd className="mt-2 text-[13px] text-mute">{day(last24h.volumeUsd)}</dd>
        </div>
        <Figure term="Trades" value={formatCount(totals.trades)} note={`${formatCount(last24h.trades)} in the last 24 hours`} />
        <Figure term="Tokens launched" value={formatCount(totals.launches)} note={`${formatCount(last24h.launches)} in the last 24 hours`} />
        <Figure
          term="Earned by creators and holders"
          value={formatUsdMetric(paid, true)}
          note={day(sumUsd(last24h.creatorUsd, last24h.holderUsd))}
        />
      </dl>
      {data.paidToHolders && data.paidToHolders.usd > 0 ? (
        <p className="mt-6 text-sm text-ink" data-testid="paid-to-holders">
          Paid to holders: <span className="tabular font-semibold">{formatUsdMetric(data.paidToHolders.usd, true)}</span>
          {data.paidToHolders.complete ? null : <span className="text-mute"> or more. Part of it could not be loaded.</span>}
        </p>
      ) : null}
      <DailyChart daily={data.daily} updatedAt={data.updatedAt} />
      <FeeShares totals={totals} split={data.split} />
      <AssetBreakdown assets={data.byAsset} />
      <BuybackSection buyback={data.buyback} />
    </>
  );
}

/** Says what the totals leave out. */
export function partialText(coverage: Pick<MetricsCoverage, "missingContracts" | "unreadTokens" | "percentScanned">): string {
  const { missingContracts, unreadTokens, percentScanned } = coverage;
  const parts: string[] = [];
  if (missingContracts.length > 0) parts.push(`OKPad's ${missingContracts.join(" and ")} couldn't be read just now, so their launches, trades and fees are not in these numbers.`);
  if (unreadTokens > 0) parts.push(`${unreadTokens === 1 ? "One launch" : `${unreadTokens} launches`} couldn't be read just now and ${unreadTokens === 1 ? "is" : "are"} not in these numbers.`);
  if (percentScanned < 100) parts.push(`Still counting: ${Math.floor(percentScanned)}% of the blocks are read, so the real totals can be higher.`);
  return parts.join(" ") || "Some activity is not in these numbers yet.";
}

function day(value: number | null): string {
  return value === null ? "Last 24 hours: no price" : `${formatUsdMetric(value, true)} in the last 24 hours`;
}

function Figure({ term, value, note }: { term: string; value: string; note: string }) {
  return (
    <div className="min-w-0 last:col-span-2 lg:last:col-span-1">
      <dt className="text-[13px] text-mute">{term}</dt>
      <dd className="mt-1 text-2xl font-semibold text-ink">{value}</dd>
      <dd className="mt-1 text-[13px] text-mute">{note}</dd>
    </div>
  );
}

/** Nothing has happened yet: say it once, and explain what will be counted. */
function Quiet({ data }: { data: MetricsResponse }) {
  const partial = data.coverage && !data.coverage.complete ? data.coverage : null;
  return (
    <>
      <Notice title={partial ? "Nothing found so far" : "No launches or trades yet"}>
        <p>
          {partial
            ? partial.missingContracts.length > 0 || partial.unreadTokens > 0
              ? partialText(partial)
              : `OKPad is still reading old blocks (${Math.floor(partial.percentScanned)}% done). Totals and a daily chart appear here when it finds a launch or a trade.`
            : "Nobody has launched a token on these contracts yet. Totals and a daily chart appear here after the first launch."}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link href="/?tab=launch" className={`inline-flex h-10 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover ${focus}`}>
            Launch a token
          </Link>
          <Link href="/docs#fee-structure" className={"text-sm text-mute hover:text-ink " + textLink}>
            How the fees work
          </Link>
        </div>
      </Notice>
      <FeeShares totals={null} split={data.split} />
      <BuybackSection buyback={data.buyback} />
    </>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7 rounded-xl border border-line bg-card p-5 sm:p-7" data-testid="analytics-notice">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute">{children}</div>
    </section>
  );
}

function Loading() {
  return (
    <div className="mt-8" aria-busy="true">
      <p className="sr-only" role="status">Loading the numbers</p>
      <div className="grid grid-cols-2 gap-6 lg:grid-cols-[1.5fr_1fr_1fr_1fr]" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={i === 0 ? "col-span-2 lg:col-span-1" : ""}>
            <div className="h-3.5 w-24 animate-pulse rounded bg-white/[0.06]" />
            <div className="mt-2.5 h-8 w-32 animate-pulse rounded bg-white/[0.08]" />
          </div>
        ))}
      </div>
      <div className="mt-10 h-[260px] animate-pulse rounded-xl bg-white/[0.03]" aria-hidden="true" />
    </div>
  );
}
