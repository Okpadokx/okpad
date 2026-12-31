"use client";

import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "@/components/LocaleLink";
import { explorerAddressUrl } from "@/lib/chains";
import { ALL_SUITES, V1_5_SUITE } from "@/lib/suites";
import { AssetBreakdown } from "./AssetBreakdown";
import { BuybackSection } from "./BuybackSection";
import { DailyChart } from "./DailyChart";
import { FeeShares } from "./FeeShares";
import { formatCount, formatTimestamp, formatUsdMetric, hasActivity, sumUsd } from "./formatters";
import { parseMetricsResponse, type MetricsCoverage, type MetricsResponse } from "./types";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  const { t } = useLocale();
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
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]"><T>Analytics</T></h1>
          <p className="mt-2 text-sm leading-relaxed text-mute" data-testid="analytics-scope">
            <T>Everything launched and traded on OKPad&apos;s{" "}
            {v(CONTRACTS.map(({ factory, name }, i) => (
              <Fragment key={factory}>
                {i > 0 ? " and " : null}
                <a className={"text-ink " + textLink} href={explorerAddressUrl("mainnet", factory)} target="_blank" rel="noopener noreferrer">
                  {name}
                </a>
              </Fragment>
            )))}{" "}
            contracts since they went live at block {v(Number(FIRST_BLOCK).toLocaleString("en-US"))}. Read from X Layer. OKPad&apos;s own test tokens
            are left out.</T>
          </p>
        </div>
        <div className="flex items-center gap-3">
          {data?.updatedAt ? <span className="text-xs text-mute"><T>Updated {v(formatTimestamp(data.updatedAt))}</T></span> : null}
          <button type="button" onClick={() => void load()} disabled={busy} className={quietButton}>
            {busy ? t("Loading") : t("Refresh")}
          </button>
        </div>
      </div>

      {!data && busy ? (
        <Loading />
      ) : !data ? (
        <Notice title={t("The numbers didn't load")}>
          <p role="alert"><T>OKPad couldn&apos;t read them from X Layer just now. Your tokens and funds are not affected.</T></p>
          <button type="button" onClick={() => void load()} className={quietButton + " mt-4"}>
            <T>Try again</T>
          </button>
        </Notice>
      ) : (
        <div className={busy ? "opacity-60 transition-opacity" : ""}>
          {failed ? (
            <p role="status" className="mt-5 text-sm text-mute">
              <T>The refresh didn&apos;t work, so these are the numbers from {v(formatTimestamp(data.updatedAt))}.</T>
            </p>
          ) : null}
          {hasActivity(data) ? <Filled data={data} /> : <Quiet data={data} />}
        </div>
      )}
    </main>
  );
}

function Filled({ data }: { data: MetricsResponse }) {
  const { t } = useLocale();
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
          <dt className="text-[13px] text-mute"><T>Traded in total</T></dt>
          <dd className="mt-1 font-display text-4xl font-semibold leading-none tracking-tight text-ink sm:text-5xl">
            {formatUsdMetric(totals.volumeUsd, true)}
          </dd>
          <dd className="mt-2 text-[13px] text-mute">{day(last24h.volumeUsd)}</dd>
        </div>
        <Figure term={t("Trades")} value={formatCount(totals.trades)} note={t`${formatCount(last24h.trades)} in the last 24 hours`} />
        <Figure term={t("Tokens launched")} value={formatCount(totals.launches)} note={t`${formatCount(last24h.launches)} in the last 24 hours`} />
        <Figure
          term={t("Earned by creators and holders")}
          value={formatUsdMetric(paid, true)}
          note={day(sumUsd(last24h.creatorUsd, last24h.holderUsd))}
        />
      </dl>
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
  const { t } = useLocale();
  const partial = data.coverage && !data.coverage.complete ? data.coverage : null;
  return (
    <>
      <Notice title={partial ? t("Nothing found so far") : t("No launches or trades yet")}>
        <p>
          {partial
            ? partial.missingContracts.length > 0 || partial.unreadTokens > 0
              ? partialText(partial)
              : t`OKPad is still reading old blocks (${Math.floor(partial.percentScanned)}% done). Totals and a daily chart appear here when it finds a launch or a trade.`
            : t("Nobody has launched a token on these contracts yet. Totals and a daily chart appear here after the first launch.")}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link href="/?tab=launch" className={`inline-flex h-10 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover ${focus}`}>
            <T>Launch a token</T>
          </Link>
          <Link href="/docs#fee-structure" className={"text-sm text-mute hover:text-ink " + textLink}>
            <T>How the fees work</T>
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
      <p className="sr-only" role="status"><T>Loading the numbers</T></p>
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
