"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ChartMetric, ChartRange, DailyMetricPoint } from "./types";
import {
  axisTicks,
  fillQuietDays,
  filterDailyByRange,
  formatAxisUsd,
  formatCount,
  formatShortDate,
  formatUsdMetric,
  getDailyMetricValue,
} from "./formatters";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const METRICS: { id: ChartMetric; label: string; about: string }[] = [
  { id: "volume", label: en.analytics_DailyChart.volume, about: en.analytics_DailyChart.valueOfAllTradesThat },
  { id: "fees", label: en.terms_page.fees, about: en.analytics_DailyChart.poolFeesAndTokenTaxes },
  { id: "revenue", label: en.analytics_DailyChart.okpadSShare, about: en.analytics_DailyChart.buybackAndTreasurySharesOf },
  { id: "launches", label: en.analytics_DailyChart.launches, about: en.analytics_DailyChart.newTokensThatDay },
];

const RANGES: { id: ChartRange; label: string }[] = [
  { id: "7d", label: en.analytics_DailyChart.n7Days },
  { id: "30d", label: en.analytics_DailyChart.n30Days },
  { id: "90d", label: en.analytics_DailyChart.n90Days },
  { id: "all", label: en.analytics_DailyChart.all },
];

const HEIGHT = 250;
const PAD = { top: 12, right: 4, bottom: 26, left: 52 };
/** Checked with the palette validator against the page background. */
const BAR = "#00A96A";
const BAR_ON = "#E6EBF2";

const show = (metric: ChartMetric, value: number | null) => (metric === "launches" ? formatCount(value) : value === null ? en.analytics_AssetBreakdown.noPrice : formatUsdMetric(value));
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";

/** Bar with a rounded top that sits flat on the baseline. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}

export function DailyChart({ daily, updatedAt }: { daily: DailyMetricPoint[]; updatedAt: string }) {
  const { tx } = useLocale();
  const [metric, setMetric] = useState<ChartMetric>("volume");
  const [range, setRange] = useState<ChartRange>("30d");
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const points = useMemo(() => filterDailyByRange(fillQuietDays(daily, updatedAt), range), [daily, updatedAt, range]);
  const values = useMemo(() => points.map((point) => getDailyMetricValue(point, metric)), [points, metric]);
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const max = known.length ? Math.max(...known) : 0;
  const ticks = axisTicks(max, metric === "launches");
  const top = ticks[ticks.length - 1] || 1;
  const about = METRICS.find((m) => m.id === metric)!;

  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const step = points.length ? plotW / points.length : plotW;
  const barW = Math.max(1, Math.min(24, step - 2));
  const y = (value: number) => PAD.top + plotH * (1 - value / top);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(plotW / 72))));

  const choose = (id: ChartMetric) => {
    setMetric(id);
    setActive(null);
  };
  const onKey = (event: KeyboardEvent) => {
    const last = points.length - 1;
    const from = active ?? last + 1;
    const next = { ArrowLeft: Math.max(0, from - 1), ArrowRight: Math.min(last, from + 1), Home: 0, End: last }[event.key];
    if (event.key === "Escape") setActive(null);
    if (next === undefined || last < 0) return;
    event.preventDefault();
    setActive(next);
  };
  const point = active === null ? null : points[active];

  return (
    <section className="mt-10" aria-labelledby="daily-heading" data-testid="analytics-chart">
      <h2 id="daily-heading" className="sr-only"><T k="analytics_DailyChart.dayByDay" /></h2>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 border-b border-line">
        <div className="flex max-w-full flex-wrap gap-x-5" role="group" aria-label={tx(en.analytics_DailyChart.whatToShow)}>
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={metric === m.id}
              onClick={() => choose(m.id)}
              className={`-mb-px border-b-2 pb-2.5 pt-1.5 text-sm font-medium transition-colors ${focus} ${metric === m.id ? "border-emerald text-ink" : "border-transparent text-mute hover:text-ink"}`}
            >
              {tx(m.label)}
            </button>
          ))}
        </div>
        <div className="flex gap-1 pb-1.5" role="group" aria-label={tx(en.analytics_DailyChart.daysToShow)}>
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => {
                setRange(r.id);
                setActive(null);
              }}
              className={`rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${focus} ${range === r.id ? "bg-white/10 text-ink" : "text-mute hover:text-ink"}`}
            >
              {tx(r.label)}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-[13px] text-mute"><T k="analytics_DailyChart.daysAreInUtc" vars={{ v0: about.about }} /></p>

      <div ref={frame} className="relative mt-3">
        {known.length === 0 ? (
          <p className="py-16 text-sm text-mute"><T k="analytics_DailyChart.thereIsNoDollarPrice" /></p>
        ) : max === 0 ? (
          <p className="py-16 text-sm text-mute"><T k="analytics_DailyChart.nothingInThisPeriod" /></p>
        ) : width > 0 ? (
          <>
            <svg
              width={width}
              height={HEIGHT}
              tabIndex={0}
              role="img"
              aria-label={tx(`${about.label} per day. Use the left and right arrow keys to read each day.`)}
              className={`block select-none rounded ${focus}`}
              onKeyDown={onKey}
              onBlur={() => setActive(null)}
              onPointerLeave={() => setActive(null)}
            >
              {ticks.map((tick) => (
                <g key={tick}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.06)"} />
                  <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" fill="#8B93A7" fontSize="12">
                    {metric === "launches" ? formatCount(tick) : formatAxisUsd(tick)}
                  </text>
                </g>
              ))}
              {points.map((p, i) => {
                const x = PAD.left + step * i;
                const value = values[i];
                const h = value ? Math.max(2, plotH * (value / top)) : 0;
                return (
                  <g key={p.date} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
                    <rect x={x} y={PAD.top} width={step} height={plotH} fill={active === i ? "rgba(255,255,255,0.05)" : "transparent"} />
                    {h > 0 ? <path d={barPath(x + (step - barW) / 2, PAD.top + plotH - h, barW, h)} fill={active === i ? BAR_ON : BAR} /> : null}
                    {i % labelEvery === 0 && x + step / 2 < width - 18 ? (
                      <text x={x + step / 2} y={HEIGHT - 7} textAnchor="middle" fill="#8B93A7" fontSize="12">
                        {formatShortDate(p.date)}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>
            {point && active !== null ? (
              <div
                aria-live="polite"
                className="pointer-events-none absolute top-0 w-max max-w-[210px] -translate-x-1/2 rounded-lg border border-white/15 bg-raised px-3 py-2 text-[13px] shadow-lift"
                style={{ left: Math.min(Math.max(PAD.left + step * (active + 0.5), 90), width - 90) }}
              >
                <div className="text-sm font-semibold text-ink">{show(metric, values[active] ?? null)}</div>
                <div className="text-mute">{formatShortDate(point.date)}</div>
              </div>
            ) : null}
          </>
        ) : (
          <div style={{ height: HEIGHT }} />
        )}
      </div>

      <details className="mt-2 text-sm">
        <summary className={`inline-block cursor-pointer rounded py-1 text-mute hover:text-ink ${focus}`}><T k="analytics_DailyChart.showAsATable" /></summary>
        <div className="mt-2 max-h-80 overflow-auto rounded-xl border border-line">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="sticky top-0 bg-raised text-xs text-mute">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-normal"><T k="analytics_DailyChart.day" /></th>
                {METRICS.map((m) => (
                  <th key={m.id} scope="col" className="px-3 py-2 text-right font-normal">{tx(m.label)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {[...points].reverse().map((p) => (
                <tr key={p.date}>
                  <th scope="row" className="px-3 py-2 text-left font-normal text-ink">{formatShortDate(p.date)}</th>
                  {METRICS.map((m) => (
                    <td key={m.id} className="tabular px-3 py-2 text-right text-ink">{show(m.id, getDailyMetricValue(p, m.id))}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
