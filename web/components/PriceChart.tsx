"use client";

import { useMemo, useState } from "react";
import { formatOkb, formatUsdPrice, formatUsdVolume } from "@/lib/format";
import type { OhlcvCandle, Timeframe } from "@/lib/marketData";
import type { SwapPoint } from "@/lib/rpc";

const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "4h", label: "4h" },
  { id: "1d", label: "1D" },
];

const W = 640;
const H = 220;
const PAD_LEFT = 10;
const PAD_RIGHT = 82;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
const VOL_HEIGHT = 34;
const PLOT_W = W - PAD_LEFT - PAD_RIGHT;
const PRICE_H = H - PAD_TOP - PAD_BOTTOM - VOL_HEIGHT - 8;

function formatAxisTime(tsSec: number, tf: Timeframe): string {
  const d = new Date(tsSec * 1000);
  if (tf === "1d") {
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatTooltipTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function PriceChart({
  candles = [],
  points = [],
  timeframe = "1h",
  onTimeframeChange,
  loading = false,
}: {
  candles?: OhlcvCandle[];
  points?: SwapPoint[];
  timeframe?: Timeframe;
  onTimeframeChange?: (tf: Timeframe) => void;
  loading?: boolean;
}) {
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hasCandles = candles.length > 0;
  const effectiveMode: "candles" | "line" = hasCandles ? mode : "line";

  const series = useMemo(() => {
    if (hasCandles) {
      return candles.map((c) => ({
        timestamp: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volumeUsd: c.volumeUsd,
        isUsd: true,
      }));
    }
    return points
      .filter((p) => p.price > 0n)
      .sort((a, b) => (a.timestamp - b.timestamp) || Number(a.blockNumber - b.blockNumber))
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
  }, [candles, hasCandles, points]);

  const geom = useMemo(() => {
    if (series.length === 0) return null;
    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;
    for (const item of series) {
      if (item.low < minP) minP = item.low;
      if (item.high > maxP) maxP = item.high;
      if (item.volumeUsd > maxVol) maxVol = item.volumeUsd;
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return null;
    const rawSpan = maxP - minP;
    const pad = rawSpan > 0 ? rawSpan * 0.12 : Math.max(maxP * 0.05, 1e-12);
    const lo = Math.max(0, minP - pad);
    const hi = maxP + pad;
    const span = hi - lo || 1;

    const count = series.length;
    const slotW = PLOT_W / Math.max(count, 1);
    const bodyW = Math.max(3, Math.min(18, slotW * 0.62));

    const yFor = (price: number) => PAD_TOP + PRICE_H - ((price - lo) / span) * PRICE_H;
    const xFor = (idx: number) =>
      count === 1 ? PAD_LEFT + PLOT_W / 2 : PAD_LEFT + slotW * idx + slotW / 2;

    const items = series.map((item, idx) => {
      const x = xFor(idx);
      const yOpen = yFor(item.open);
      const yClose = yFor(item.close);
      const yHigh = yFor(item.high);
      const yLow = yFor(item.low);
      const volH = maxVol > 0 ? Math.max(1.5, (item.volumeUsd / maxVol) * VOL_HEIGHT) : 0;
      return {
        ...item,
        idx,
        x,
        yOpen,
        yClose,
        yHigh,
        yLow,
        bodyTop: Math.min(yOpen, yClose),
        bodyHeight: Math.max(2, Math.abs(yClose - yOpen)),
        up: item.close >= item.open,
        volH,
      };
    });

    const linePath = items
      .map((item, idx) => `${idx === 0 ? "M" : "L"}${item.x.toFixed(1)},${item.yClose.toFixed(1)}`)
      .join(" ");

    const areaPath =
      items.length > 1
        ? `${linePath} L${items[items.length - 1].x.toFixed(1)},${(PAD_TOP + PRICE_H).toFixed(1)} L${items[0].x.toFixed(1)},${(PAD_TOP + PRICE_H).toFixed(1)} Z`
        : "";

    const ticks = [0, 0.33, 0.66, 1].map((ratio) => {
      const price = hi - ratio * span;
      const y = PAD_TOP + ratio * PRICE_H;
      return { price, y };
    });

    const timeLabels: Array<{ x: number; label: string }> = [];
    if (items.length === 1) {
      timeLabels.push({ x: items[0].x, label: formatAxisTime(items[0].timestamp, timeframe) });
    } else if (items.length > 1) {
      const picks = [0, Math.floor((items.length - 1) / 2), items.length - 1];
      const seen = new Set<number>();
      for (const p of picks) {
        if (seen.has(p)) continue;
        seen.add(p);
        timeLabels.push({ x: items[p].x, label: formatAxisTime(items[p].timestamp, timeframe) });
      }
    }

    return { items, bodyW, linePath, areaPath, ticks, timeLabels, slotW };
  }, [series, timeframe]);

  const active = hoverIdx !== null && geom?.items[hoverIdx] ? geom.items[hoverIdx] : geom?.items[geom.items.length - 1] ?? null;

  return (
    <div className="rounded-2xl border border-line bg-raised p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-display text-sm font-medium">Price chart</div>
          <div className="flex rounded-lg border border-line p-0.5 text-[11px]" role="group" aria-label="Chart mode">
            <button
              type="button"
              className={`rounded-md px-2 py-0.5 ${effectiveMode === "candles" ? "bg-cta hover:bg-cta-hover text-cta-ink font-semibold" : "text-mute"}`}
              onClick={() => setMode("candles")}
              disabled={!hasCandles}
            >
              Candles
            </button>
            <button
              type="button"
              className={`rounded-md px-2 py-0.5 ${effectiveMode === "line" ? "bg-cta hover:bg-cta-hover text-cta-ink font-semibold" : "text-mute"}`}
              onClick={() => setMode("line")}
            >
              Line
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rounded-lg border px-2 py-0.5 text-[11px] tabular ${timeframe === item.id ? "border-lime text-lime" : "border-line text-mute"}`}
              onClick={() => onTimeframeChange?.(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {active ? (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular text-mute">
          {active.isUsd ? (
            <>
              <span>O <span className="text-ink">{formatUsdPrice(active.open)}</span></span>
              <span>H <span className="text-ink">{formatUsdPrice(active.high)}</span></span>
              <span>L <span className="text-ink">{formatUsdPrice(active.low)}</span></span>
              <span>C <span className={active.up ? "text-emerald" : "text-sell"}>{formatUsdPrice(active.close)}</span></span>
              <span>Vol <span className="text-ink">{formatUsdVolume(active.volumeUsd)}</span></span>
            </>
          ) : (
            <span>Price <span className="text-ink">{formatOkb((active as { rawPrice?: bigint }).rawPrice, 8)} OKB</span></span>
          )}
          {active.timestamp > 0 ? <span>{formatTooltipTime(active.timestamp)}</span> : null}
        </div>
      ) : null}

      {loading && !geom ? (
        <div className="rounded border border-dashed border-line px-3 py-10 text-center text-sm text-mute">
          Loading market candles…
        </div>
      ) : !geom ? (
        <div className="rounded border border-dashed border-line px-3 py-10 text-center">
          <div className="text-sm font-medium">No trades yet</div>
          <p className="mt-1 text-sm text-mute">The chart stays empty until the first on-chain swap.</p>
        </div>
      ) : (
        <div className="overflow-hidden">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-56 w-full select-none"
            role="img"
            aria-label="Live token price chart"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="okpadLineArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#B8FF2C" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#B8FF2C" stopOpacity="0" />
              </linearGradient>
            </defs>

            {geom.ticks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={PAD_LEFT}
                  x2={W - PAD_RIGHT}
                  y1={tick.y}
                  y2={tick.y}
                  stroke="rgba(255,255,255,0.07)"
                  strokeDasharray="3 3"
                />
                <text
                  x={W - PAD_RIGHT + 6}
                  y={tick.y + 3}
                  fill="#8B949E"
                  fontSize="10"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {geom.items[0]?.isUsd ? formatUsdPrice(tick.price) : tick.price.toFixed(6)}
                </text>
              </g>
            ))}

            {geom.items.map((item) => (
              <rect
                key={`vol-${item.idx}`}
                x={item.x - geom.bodyW / 2}
                y={H - PAD_BOTTOM - item.volH}
                width={geom.bodyW}
                height={item.volH}
                fill={item.up ? "rgba(0, 229, 153, 0.22)" : "rgba(255, 77, 106, 0.22)"}
                rx="1"
              />
            ))}

            {effectiveMode === "candles" ? (
              geom.items.map((item) => (
                <g key={`c-${item.idx}`}>
                  <line
                    x1={item.x}
                    x2={item.x}
                    y1={item.yHigh}
                    y2={item.yLow}
                    stroke={item.up ? "#00E599" : "#FF4D6A"}
                    strokeWidth="1.4"
                  />
                  <rect
                    x={item.x - geom.bodyW / 2}
                    y={item.bodyTop}
                    width={geom.bodyW}
                    height={item.bodyHeight}
                    fill={item.up ? "#00E599" : "#FF4D6A"}
                    rx="1"
                  />
                </g>
              ))
            ) : (
              <>
                {geom.areaPath ? <path d={geom.areaPath} fill="url(#okpadLineArea)" /> : null}
                <path d={geom.linePath} fill="none" stroke="#B8FF2C" strokeWidth="2" />
              </>
            )}

            {hoverIdx !== null && geom.items[hoverIdx] ? (
              <g pointerEvents="none">
                <line
                  x1={geom.items[hoverIdx].x}
                  x2={geom.items[hoverIdx].x}
                  y1={PAD_TOP}
                  y2={H - PAD_BOTTOM}
                  stroke="rgba(255,255,255,0.28)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={PAD_LEFT}
                  x2={W - PAD_RIGHT}
                  y1={geom.items[hoverIdx].yClose}
                  y2={geom.items[hoverIdx].yClose}
                  stroke="rgba(255,255,255,0.2)"
                  strokeDasharray="3 3"
                />
              </g>
            ) : null}

            {geom.timeLabels.map((lbl, i) => (
              <text
                key={i}
                x={lbl.x}
                y={H - 6}
                textAnchor={i === 0 ? "start" : i === geom.timeLabels.length - 1 ? "end" : "middle"}
                fill="#8B949E"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {lbl.label}
              </text>
            ))}

            {geom.items.map((item) => (
              <rect
                key={`hit-${item.idx}`}
                x={Math.max(PAD_LEFT, item.x - geom.slotW / 2)}
                y={PAD_TOP}
                width={Math.max(8, geom.slotW)}
                height={H - PAD_TOP - PAD_BOTTOM}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(item.idx)}
                onClick={() => setHoverIdx(item.idx)}
              />
            ))}
          </svg>
        </div>
      )}
    </div>
  );
}
