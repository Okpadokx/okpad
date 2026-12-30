"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CandlestickData,
  HistogramData,
  IChartApi,
  ISeriesApi,
  LineData,
  MouseEventParams,
  Time,
  UTCTimestamp,
} from "lightweight-charts";
import { formatDexNumber, formatUsdPrice, formatUsdVolume } from "@/lib/format";
import type { OhlcvCandle, Timeframe } from "@/lib/marketData";
import type { SwapPoint } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "4h", label: "4h" },
  { id: "1d", label: "1D" },
];

const UP = "#2AD981";
const DOWN = "#F43F5E";
const UP_VOL = "rgba(42, 217, 129, 0.38)";
const DOWN_VOL = "rgba(244, 63, 94, 0.38)";
const BG = "#0B0E14";
const GRID = "rgba(255, 255, 255, 0.06)";
const BORDER = "rgba(255, 255, 255, 0.10)";
const MUTED = "#8B949E";

/** Every state of the chart takes the same space, so loading it never moves the page. */
const PLOT = "h-64 w-full sm:h-72 lg:h-80";

type ChartRow = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
  isUsd: boolean;
  rawPrice?: bigint;
};

type Readout = ChartRow & { up: boolean };

function formatTooltipTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Plain-decimal / subscript-zero price text for the axis and crosshair label.
 * Never falls back to scientific notation such as 1e-7.
 */
export function formatChartPrice(value: number, isUsd: boolean): string {
  if (!Number.isFinite(value)) return isUsd ? "$0" : "0";
  if (isUsd) return formatUsdPrice(value);
  if (value === 0) return "0";
  const text = formatDexNumber(value, 6);
  return /e/i.test(text) ? value.toFixed(18).replace(/0+$/u, "").replace(/\.$/u, "") : text;
}

function precisionFor(rows: ChartRow[]): { precision: number; minMove: number } {
  let minPositive = Infinity;
  for (const row of rows) {
    for (const v of [row.open, row.high, row.low, row.close]) {
      if (v > 0 && v < minPositive) minPositive = v;
    }
  }
  if (!Number.isFinite(minPositive)) return { precision: 6, minMove: 0.000001 };
  if (minPositive >= 1) return { precision: 4, minMove: 0.0001 };
  // Keep roughly four significant digits below the smallest price on screen.
  const exponent = Math.floor(Math.log10(minPositive));
  const precision = Math.min(16, Math.max(4, -exponent + 4));
  return { precision, minMove: 10 ** -precision };
}

function timeKey(time: Time | undefined): number | null {
  if (typeof time === "number") return time;
  if (time && typeof time === "object" && "year" in time) {
    return Math.floor(Date.UTC(time.year, time.month - 1, time.day) / 1000);
  }
  return null;
}

export function PriceChart({
  candles = [],
  points = [],
  timeframe = "5m",
  onTimeframeChange,
  loading = false,
  quoteSymbol = "OKB",
}: {
  candles?: OhlcvCandle[];
  points?: SwapPoint[];
  timeframe?: Timeframe;
  onTimeframeChange?: (tf: Timeframe) => void;
  loading?: boolean;
  /** Coin the points are priced in when there are no dollar candles. */
  quoteSymbol?: string;
}) {
  const { tx } = useLocale();
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [hover, setHover] = useState<Readout | null>(null);
  const [chartReady, setChartReady] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const rowsByTimeRef = useRef<Map<number, ChartRow>>(new Map());
  const fitKeyRef = useRef<string>("");

  const hasCandles = candles.length > 0;
  const effectiveMode: "candles" | "line" = hasCandles ? mode : "line";

  const series = useMemo<ChartRow[]>(() => {
    const rows: ChartRow[] = hasCandles
      ? candles.map((c) => ({
          timestamp: c.timestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volumeUsd: c.volumeUsd,
          isUsd: true,
        }))
      : points
          .filter((p) => p.price > 0n)
          .sort((a, b) => a.timestamp - b.timestamp || Number(a.blockNumber - b.blockNumber))
          .map((p) => {
            const val = Number(p.price) / 1e18;
            return {
              timestamp: p.timestamp,
              open: val,
              high: val,
              low: val,
              close: val,
              volumeUsd: 0,
              isUsd: false,
              rawPrice: p.price,
            };
          });

    // lightweight-charts needs strictly ascending, unique timestamps.
    const byTime = new Map<number, ChartRow>();
    for (const row of rows) {
      if (!Number.isFinite(row.timestamp) || row.timestamp <= 0) continue;
      if (![row.open, row.high, row.low, row.close].every((v) => Number.isFinite(v) && v > 0)) continue;
      byTime.set(Math.floor(row.timestamp), { ...row, timestamp: Math.floor(row.timestamp) });
    }
    return [...byTime.values()].sort((a, b) => a.timestamp - b.timestamp);
  }, [candles, hasCandles, points]);

  const hasData = series.length > 0;
  const isUsd = series[0]?.isUsd ?? true;

  // Create the chart once the container is mounted.
  useEffect(() => {
    if (!hasData) return;
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      const lc = await import("lightweight-charts");
      if (disposed || !containerRef.current) return;

      const chart = lc.createChart(containerRef.current, {
        autoSize: true,
        localization: {
          locale: "en-US",
          timeFormatter: (time: Time) => {
            const sec = typeof time === "number" ? time : null;
            return sec === null ? "" : formatTooltipTime(sec);
          },
        },
        layout: {
          background: { type: lc.ColorType.Solid, color: BG },
          textColor: MUTED,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: 11,
          attributionLogo: true,
        },
        grid: {
          vertLines: { color: GRID },
          horzLines: { color: GRID },
        },
        rightPriceScale: {
          borderColor: BORDER,
          scaleMargins: { top: 0.08, bottom: 0.24 },
        },
        timeScale: {
          borderColor: BORDER,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 4,
          barSpacing: 8,
          minBarSpacing: 1.5,
          // Keep sparse histories (a handful of candles) from stretching into giant blocks.
          maxBarSpacing: 28,
        },
        crosshair: {
          mode: lc.CrosshairMode.Normal,
          vertLine: { color: "rgba(255,255,255,0.28)", labelBackgroundColor: "#1F2937" },
          horzLine: { color: "rgba(255,255,255,0.22)", labelBackgroundColor: "#1F2937" },
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: false,
        },
        handleScale: {
          axisPressedMouseMove: true,
          mouseWheel: true,
          pinch: true,
        },
        kineticScroll: { mouse: false, touch: true },
      });

      const candleSeries = chart.addSeries(lc.CandlestickSeries, {
        upColor: UP,
        downColor: DOWN,
        borderUpColor: UP,
        borderDownColor: DOWN,
        wickUpColor: UP,
        wickDownColor: DOWN,
        priceLineColor: "rgba(255,255,255,0.35)",
      });
      const lineSeries = chart.addSeries(lc.LineSeries, {
        color: UP,
        lineWidth: 2,
        priceLineColor: "rgba(255,255,255,0.35)",
        crosshairMarkerBorderColor: BG,
        crosshairMarkerBackgroundColor: UP,
      });
      const volumeSeries = chart.addSeries(lc.HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });

      const onCrosshair = (param: MouseEventParams<Time>) => {
        const key = timeKey(param.time);
        if (key === null || !param.point) {
          setHover(null);
          return;
        }
        const row = rowsByTimeRef.current.get(key);
        if (!row) {
          setHover(null);
          return;
        }
        setHover({ ...row, up: row.close >= row.open });
      };
      chart.subscribeCrosshairMove(onCrosshair);

      const observer =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(() => {
              const el = containerRef.current;
              if (!el) return;
              const width = Math.floor(el.clientWidth);
              const height = Math.floor(el.clientHeight);
              if (width > 0 && height > 0) chart.resize(width, height);
            })
          : null;
      observer?.observe(containerRef.current);

      chartRef.current = chart;
      candleSeriesRef.current = candleSeries;
      lineSeriesRef.current = lineSeries;
      volumeSeriesRef.current = volumeSeries;
      setChartReady(true);

      cleanup = () => {
        observer?.disconnect();
        chart.unsubscribeCrosshairMove(onCrosshair);
        chart.remove();
        chartRef.current = null;
        candleSeriesRef.current = null;
        lineSeriesRef.current = null;
        volumeSeriesRef.current = null;
        setChartReady(false);
      };
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [hasData]);

  // Push data into the series whenever candles, points, mode, or timeframe change.
  useEffect(() => {
    if (!chartReady) return;
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const lineSeries = lineSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !lineSeries || !volumeSeries) return;

    const byTime = new Map<number, ChartRow>();
    for (const row of series) byTime.set(row.timestamp, row);
    rowsByTimeRef.current = byTime;
    setHover(null);

    const { minMove } = precisionFor(series);
    const priceFormat = {
      type: "custom" as const,
      minMove,
      formatter: (price: number) => formatChartPrice(price, isUsd),
    };
    candleSeries.applyOptions({ priceFormat });
    lineSeries.applyOptions({ priceFormat });

    const candleData: CandlestickData<UTCTimestamp>[] = series.map((row) => ({
      time: row.timestamp as UTCTimestamp,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
    }));
    const lineData: LineData<UTCTimestamp>[] = series.map((row) => ({
      time: row.timestamp as UTCTimestamp,
      value: row.close,
    }));
    const volumeData: HistogramData<UTCTimestamp>[] = series.map((row) => ({
      time: row.timestamp as UTCTimestamp,
      value: row.volumeUsd,
      color: row.close >= row.open ? UP_VOL : DOWN_VOL,
    }));

    candleSeries.setData(effectiveMode === "candles" ? candleData : []);
    lineSeries.setData(effectiveMode === "line" ? lineData : []);
    volumeSeries.setData(volumeData);

    const fitKey = `${timeframe}:${effectiveMode}:${series.length > 0 ? "data" : "empty"}`;
    if (fitKeyRef.current !== fitKey) {
      fitKeyRef.current = fitKey;
      chart.timeScale().fitContent();
    }
  }, [chartReady, series, effectiveMode, timeframe, isUsd]);

  const resetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.timeScale().fitContent();
    chart.priceScale("right").applyOptions({ autoScale: true });
  }, []);

  const last = series.length > 0 ? series[series.length - 1] : null;
  const active: Readout | null = hover ?? (last ? { ...last, up: last.close >= last.open } : null);

  const modeButton = (active_: boolean) =>
    `min-h-9 rounded-md px-3 sm:min-h-0 sm:px-2 sm:py-0.5 ${active_ ? "bg-cta hover:bg-cta-hover text-cta-ink font-semibold" : "text-mute"}`;

  return (
    <div className="rounded-2xl border border-line bg-raised p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-display text-sm font-medium"><T k="PriceChart.priceChart" /></div>
          <div className="flex rounded-lg border border-line p-0.5 text-[11px]" role="group" aria-label={tx(en.PriceChart.chartMode)}>
            <button
              type="button"
              className={modeButton(effectiveMode === "candles")}
              onClick={() => setMode("candles")}
              disabled={!hasCandles}
              aria-pressed={effectiveMode === "candles"}
            ><T k="PriceChart.candles" /></button>
            <button
              type="button"
              className={modeButton(effectiveMode === "line")}
              onClick={() => setMode("line")}
              aria-pressed={effectiveMode === "line"}
            ><T k="PriceChart.line" /></button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={tx(en.PriceChart.chartTimeframe)}>
          {TIMEFRAMES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={timeframe === item.id}
              className={`min-h-10 rounded-lg border px-2.5 text-[11px] tabular sm:min-h-0 sm:px-2 sm:py-0.5 ${
                timeframe === item.id ? "border-cta bg-cta text-cta-ink font-semibold" : "border-line text-mute hover:text-ink"
              }`}
              onClick={() => onTimeframeChange?.(item.id)}
            >
              {tx(item.label)}
            </button>
          ))}
          <button
            type="button"
            className="min-h-10 rounded-lg border border-line px-2.5 text-[11px] text-mute hover:text-ink disabled:opacity-45 sm:min-h-0 sm:px-2 sm:py-0.5"
            onClick={resetView}
            disabled={!hasData}
            title={tx(en.PriceChart.resetChartView)}
          ><T k="PriceChart.reset" /></button>
        </div>
      </div>

      <div className="mb-2 flex min-h-[38px] flex-wrap content-start items-center gap-x-3 gap-y-1 text-[11px] tabular text-mute sm:min-h-[17px]" data-testid="chart-ohlcv-readout">
      {active ? (
        <>
          {active.isUsd ? (
            <>
              <span>O <span className="text-ink">{formatUsdPrice(active.open)}</span></span>
              <span>H <span className="text-ink">{formatUsdPrice(active.high)}</span></span>
              <span>L <span className="text-ink">{formatUsdPrice(active.low)}</span></span>
              <span>C <span className={active.up ? "text-cta" : "text-sell"}>{formatUsdPrice(active.close)}</span></span>
              <span><T k="PriceChart.vol" vars={{ v0: formatUsdVolume(active.volumeUsd) }} parts={{ t0: <span className="text-ink">{formatUsdVolume(active.volumeUsd)}</span> }} /></span>
            </>
          ) : (
            <span><T k="PriceChart.priceQuote" vars={{ v0: formatChartPrice(active.close, false), v1: quoteSymbol }} parts={{ t0: <span className="text-ink">{formatChartPrice(active.close, false)} {quoteSymbol}</span> }} /></span>
          )}
          {active.timestamp > 0 ? <span>{formatTooltipTime(active.timestamp)}</span> : null}
        </>
      ) : null}
      </div>

      {loading && !hasData ? (
        <div className={PLOT + " flex items-center justify-center text-center text-sm text-mute"} role="status"><T k="PriceChart.loadingTheChart" /></div>
      ) : !hasData ? (
        <div className={PLOT + " flex flex-col items-center justify-center px-3 text-center"}>
          <div className="text-sm font-medium"><T k="PriceChart.noRecentTrades" /></div>
          <p className="mt-1 text-sm text-mute"><T k="PriceChart.theChartFillsInWhen" /></p>
        </div>
      ) : (
        <div
          ref={containerRef}
          className={PLOT + " relative overflow-hidden rounded-lg"}
          role="img"
          aria-label={tx(en.PriceChart.interactiveTokenPriceChartDrag)}
          data-testid="price-chart-canvas"
        />
      )}
    </div>
  );
}
