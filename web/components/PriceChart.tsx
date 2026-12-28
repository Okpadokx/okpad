"use client";

import { useMemo, useState } from "react";
import { formatOkb } from "@/lib/format";
import type { SwapPoint } from "@/lib/rpc";

const RANGES = [
  { id: "5m", label: "5m", seconds: 5 * 60 },
  { id: "1h", label: "1h", seconds: 60 * 60 },
  { id: "4h", label: "4h", seconds: 4 * 60 * 60 },
  { id: "24h", label: "24h", seconds: 24 * 60 * 60 },
  { id: "all", label: "All", seconds: 0 },
] as const;

export function PriceChart({ points }: { points: SwapPoint[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("all");
  const [hover, setHover] = useState<number | null>(null);
  const visible = useMemo(() => {
    const selected = RANGES.find((item) => item.id === range);
    if (!selected || selected.seconds === 0) return points;
    const cutoff = Math.floor(Date.now() / 1000) - selected.seconds;
    return points.filter((point) => point.timestamp >= cutoff);
  }, [points, range]);

  const chart = useMemo(() => {
    if (visible.length === 0) return null;
    const prices = visible.map((point) => Number(point.price));
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const span = max - min || 1;
    const coords = visible.map((point, index) => {
      const x = visible.length === 1 ? 160 : (index / (visible.length - 1)) * 320;
      const y = 110 - ((Number(point.price) - min) / span) * 90;
      return { x, y, point };
    });
    return { coords, path: coords.map((item, index) => `${index === 0 ? "M" : "L"}${item.x.toFixed(1)} ${item.y.toFixed(1)}`).join(" ") };
  }, [visible]);

  return (
    <div className="rounded-2xl border border-line bg-raised p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="font-display text-sm font-medium">Price chart</div>
        <div className="flex flex-wrap gap-1">
          {RANGES.map((item) => (
            <button
              key={item.id}
              className={`rounded-lg border px-2 py-0.5 text-[11px] ${range === item.id ? "border-lime text-lime" : "border-line text-mute"}`}
              onClick={() => setRange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {!chart ? (
        <div className="rounded border border-dashed border-line px-3 py-8 text-center">
          <div className="text-sm font-medium">No trades yet</div>
          <p className="mt-1 text-sm text-mute">The chart stays empty until the first on-chain swap.</p>
        </div>
      ) : (
        <div>
          <svg viewBox="0 0 320 120" className="h-40 w-full" role="img" aria-label="On-chain price chart">
            <path d={chart.path} fill="none" stroke="#B8FF2C" strokeWidth="2.2" />
            {chart.coords.map((item, index) => (
              <circle
                key={`${item.point.blockNumber}-${index}`}
                cx={item.x}
                cy={item.y}
                r={hover === index ? 4 : 2.5}
                fill="#00E599"
                onMouseEnter={() => setHover(index)}
                onMouseLeave={() => setHover(null)}
              />
            ))}
          </svg>
          <div className="mt-1 text-xs tabular text-mute">
            {hover !== null && visible[hover]
              ? `${formatOkb(visible[hover].price, 8)} ${"OKB"} · ${new Date(visible[hover].timestamp * 1000).toLocaleString()}`
              : `${visible.length} on-chain swap${visible.length === 1 ? "" : "s"}`}
          </div>
        </div>
      )}
    </div>
  );
}
