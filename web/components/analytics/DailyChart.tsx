"use client";

import { useMemo, useState } from "react";
import type { ChartMetric, ChartRange, DailyMetricPoint } from "./types";
import {
  computeDailyRevenue,
  filterDailyByRange,
  formatCount,
  formatShortDate,
  formatUsdMetric,
  getDailyMetricValue,
} from "./formatters";

const METRIC_OPTIONS: { id: ChartMetric; label: string }[] = [
  { id: "revenue", label: "Revenue" },
  { id: "volume", label: "Volume" },
  { id: "fees", label: "Fees" },
  { id: "launches", label: "Launches" },
];

const RANGE_OPTIONS: { id: ChartRange; label: string }[] = [
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "ALL" },
];

function formatValue(metric: ChartMetric, value: number | null, compact = false): string {
  if (metric === "launches") return formatCount(value);
  return formatUsdMetric(value, compact);
}

export function DailyChart({ daily }: { daily: DailyMetricPoint[] }) {
  const [metric, setMetric] = useState<ChartMetric>("revenue");
  const [range, setRange] = useState<ChartRange>("30d");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const points = useMemo(() => filterDailyByRange(daily, range), [daily, range]);

  const series = useMemo(
    () => points.map((point) => ({ point, value: getDailyMetricValue(point, metric) })),
    [points, metric],
  );

  const { maxValue, sumValue, hasAnyNumeric } = useMemo(() => {
    let max = 0;
    let sum = 0;
    let any = false;
    for (const item of series) {
      if (item.value !== null && Number.isFinite(item.value)) {
        any = true;
        if (item.value > max) max = item.value;
        sum += item.value;
      }
    }
    return { maxValue: max, sumValue: any ? sum : null, hasAnyNumeric: any };
  }, [series]);

  const activeIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < series.length
      ? hoveredIndex
      : series.length > 0
        ? series.length - 1
        : null;
  const activeItem = activeIndex !== null ? series[activeIndex] : null;

  const width = 640;
  const height = 220;
  const padTop = 14;
  const padBottom = 28;
  const padLeft = 64;
  const padRight = 10;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const yTicks = [1, 0.5, 0];
  const xTickIndices = useMemo(() => {
    const n = series.length;
    if (n === 0) return [] as number[];
    if (n <= 5) return Array.from({ length: n }, (_, i) => i);
    const desired = 5;
    const step = (n - 1) / (desired - 1);
    return Array.from({ length: desired }, (_, i) => Math.round(i * step));
  }, [series.length]);

  const barStep = series.length > 0 ? plotW / series.length : plotW;
  const barWidth = Math.max(3, Math.min(28, barStep * 0.68));

  return (
    <section className="border-t border-line pt-7" aria-labelledby="daily-activity-heading">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <h2 id="daily-activity-heading" className="font-display text-lg font-semibold tracking-tight text-ink">
            Daily Activity
          </h2>
          <p className="mt-1 text-xs text-mute">
            {metric === "revenue"
              ? "Daily protocol revenue (treasury + buyback flow + launch fees)."
              : metric === "volume"
                ? "Daily trading volume across launched pools."
                : metric === "fees"
                  ? "Daily 1% pool trading fees before distribution."
                  : "Daily new token launches on X Layer."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-line bg-[#090C11]" role="group" aria-label="Chart metric">
            {METRIC_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setMetric(opt.id);
                  setHoveredIndex(null);
                }}
                aria-pressed={metric === opt.id}
                className={[
                  "px-2.5 py-1.5 text-xs font-medium transition-colors",
                  metric === opt.id
                    ? "bg-[#00E38A] text-[#05070B]"
                    : "text-mute hover:bg-white/[0.04] hover:text-ink",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex border border-line bg-[#090C11]" role="group" aria-label="Date range">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setRange(opt.id);
                  setHoveredIndex(null);
                }}
                aria-pressed={range === opt.id}
                className={[
                  "px-2.5 py-1.5 font-mono text-xs transition-colors",
                  range === opt.id
                    ? "bg-white/[0.12] font-semibold text-ink"
                    : "text-mute hover:bg-white/[0.04] hover:text-ink",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2 border-y border-line py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-mute">
            Range total ({range.toUpperCase()}):{" "}
            <span className="tabular font-semibold text-ink">{formatValue(metric, sumValue)}</span>
          </span>
          {activeItem ? (
            <span className="text-mute">
              {formatShortDate(activeItem.point.date)}:{" "}
              <span className="tabular font-semibold text-[#00E38A]">
                {formatValue(metric, activeItem.value)}
              </span>
            </span>
          ) : null}
        </div>
        {activeItem ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-mute">
            <span>Rev {formatUsdMetric(computeDailyRevenue(activeItem.point), true)}</span>
            <span>Vol {formatUsdMetric(activeItem.point.volumeUsd, true)}</span>
            <span>Fees {formatUsdMetric(activeItem.point.feesUsd, true)}</span>
            <span>Launches {formatCount(activeItem.point.launches)}</span>
          </div>
        ) : null}
      </div>

      {series.length === 0 ? (
        <div className="mt-4 border border-dashed border-white/[0.1] px-4 py-12 text-center">
          <p className="text-sm font-medium text-ink">No daily activity yet</p>
          <p className="mt-1 text-xs text-mute">Daily trading and fee bars will appear once on-chain data is indexed.</p>
        </div>
      ) : !hasAnyNumeric ? (
        <div className="mt-4 border border-dashed border-white/[0.1] px-4 py-12 text-center">
          <p className="text-sm font-medium text-ink">USD pricing unavailable for this range</p>
          <p className="mt-1 text-xs text-mute">
            Live quote prices were unavailable for the selected days. Switch to Launches or check back shortly.
          </p>
        </div>
      ) : (
        <div className="mt-4 w-full" onMouseLeave={() => setHoveredIndex(null)}>
          <svg
            viewBox={"0 0 " + width + " " + height}
            className="h-[200px] w-full select-none sm:h-[240px]"
            role="img"
            aria-label={"Daily " + metric + " chart over " + range.toUpperCase()}
          >
            {yTicks.map((ratio) => {
              const y = padTop + plotH * (1 - ratio);
              const labelVal = maxValue * ratio;
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={y}
                    y2={y}
                    stroke="rgba(255,255,255,0.07)"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#8B93A7"
                    fontSize="12"
                    fontFamily="var(--font-mono), monospace"
                  >
                    {maxValue === 0 && ratio > 0 ? "" : formatValue(metric, labelVal, true)}
                  </text>
                </g>
              );
            })}

            {series.map((item, idx) => {
              const cx = padLeft + barStep * idx + barStep / 2;
              const x = cx - barWidth / 2;
              const val = item.value;
              const barH =
                val !== null && maxValue > 0 ? Math.max(val > 0 ? 2 : 0, (val / maxValue) * plotH) : 0;
              const y = padTop + plotH - barH;
              const isActive = activeIndex === idx;
              return (
                <g
                  key={item.point.date}
                  onMouseEnter={() => setHoveredIndex(idx)}
                  onClick={() => setHoveredIndex(idx)}
                  className="cursor-pointer"
                >
                  <rect
                    x={padLeft + barStep * idx}
                    y={padTop}
                    width={barStep}
                    height={plotH}
                    fill={isActive ? "rgba(255,255,255,0.035)" : "transparent"}
                  />
                  {barH > 0 ? (
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barH}
                      rx="1"
                      fill={isActive ? "#00E38A" : "rgba(0,227,138,0.58)"}
                    />
                  ) : null}
                </g>
              );
            })}

            {xTickIndices.map((idx) => {
              const item = series[idx];
              if (!item) return null;
              const cx = padLeft + barStep * idx + barStep / 2;
              return (
                <text
                  key={"x-" + idx}
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  fill="#8B93A7"
                  fontSize="12"
                  fontFamily="var(--font-mono), monospace"
                >
                  {formatShortDate(item.point.date)}
                </text>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
