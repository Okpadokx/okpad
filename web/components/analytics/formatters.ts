import type {
  AssetMetricRow,
  ChartMetric,
  ChartRange,
  DailyMetricPoint,
  MetricsResponse,
  MetricsTotals,
} from "./types.ts";

/**
 * Protocol revenue = treasury fees + buyback & burn reserve flow + launch fees.
 * Returns null if none of the USD components have a live price.
 */
export function computeProtocolRevenue(totals: Pick<MetricsTotals, "treasuryUsd" | "buybackUsd" | "launchFeesUsd">): number | null {
  const parts = [totals.treasuryUsd, totals.buybackUsd, totals.launchFeesUsd].filter(
    (v): v is number => v !== null && Number.isFinite(v),
  );
  if (parts.length === 0) return null;
  return parts.reduce((sum, v) => sum + v, 0);
}

/**
 * Daily protocol revenue = treasury fees + buyback & burn flow + launch fees,
 * the same definition as the headline Total Revenue.
 * Returns null when none of the USD components are available.
 */
export function computeDailyRevenue(
  point: Pick<DailyMetricPoint, "treasuryUsd" | "buybackUsd"> & { launchFeesUsd?: number | null },
): number | null {
  const parts = [point.treasuryUsd, point.buybackUsd, point.launchFeesUsd ?? null].filter(
    (v): v is number => v !== null && Number.isFinite(v),
  );
  if (parts.length === 0) return null;
  return parts.reduce((sum, v) => sum + v, 0);
}

export function getDailyMetricValue(point: DailyMetricPoint, metric: ChartMetric): number | null {
  switch (metric) {
    case "revenue":
      return computeDailyRevenue(point);
    case "volume":
      return point.volumeUsd;
    case "fees":
      return point.feesUsd;
    case "launches":
      return point.launches;
  }
}

export function filterDailyByRange(daily: DailyMetricPoint[], range: ChartRange): DailyMetricPoint[] {
  if (range === "all" || daily.length === 0) return daily;
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  if (daily.length <= days) return daily;
  return daily.slice(-days);
}

const DAY_MS = 86_400_000;

/**
 * The API lists only days when something happened. This adds the quiet days in between, and up to
 * today, so bars sit at their real distance from each other.
 */
export function fillQuietDays(daily: DailyMetricPoint[], updatedAt: string): DailyMetricPoint[] {
  const first = Date.parse((daily[0]?.date ?? "") + "T00:00:00Z");
  const last = Date.parse((daily[daily.length - 1]?.date ?? "") + "T00:00:00Z");
  if (!Number.isFinite(first) || !Number.isFinite(last)) return daily;
  const today = Date.parse(updatedAt.slice(0, 10) + "T00:00:00Z");
  const end = Number.isFinite(today) ? Math.max(last, today) : last;
  if ((end - first) / DAY_MS > 3_650) return daily;
  const byDate = new Map(daily.map((point) => [point.date, point]));
  const days: DailyMetricPoint[] = [];
  for (let at = first; at <= end; at += DAY_MS) {
    const date = new Date(at).toISOString().slice(0, 10);
    days.push(
      byDate.get(date) ?? {
        date,
        volumeUsd: 0,
        feesUsd: 0,
        treasuryUsd: 0,
        buybackUsd: 0,
        creatorUsd: 0,
        holderUsd: 0,
        launches: 0,
        launchFeesUsd: 0,
      },
    );
  }
  return days;
}

/** Round numbers for the value axis, from 0 up to at least `max`. */
export function axisTicks(max: number, wholeOnly = false): number[] {
  if (!(max > 0) || !Number.isFinite(max)) return [0];
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? rough;
  if (wholeOnly) step = Math.max(1, Math.ceil(step));
  const count = Math.ceil(max / step - 1e-9);
  return Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

/** Axis labels: short, and without needless cents. */
export function formatAxisUsd(value: number): string {
  if (value === 0) return "$0";
  if (value >= 1_000_000) return `$${Number((value / 1_000_000).toFixed(2))}M`;
  if (value >= 10_000) return `$${Number((value / 1_000).toFixed(1))}K`;
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 4 : 2 })}`;
}

/** Adds dollar amounts, ignoring ones that have no price. Null when none has a price. */
/** Treasury receipts shown on the fee split: the 10% pool share plus launch fees. */
export function treasuryReceivedUsd(treasuryUsd: number | null | undefined, launchFeesUsd: number | null | undefined): number | null {
  return sumUsd(treasuryUsd, launchFeesUsd);
}

export function sumUsd(...values: (number | null | undefined)[]): number | null {
  const known = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return known.length === 0 ? null : known.reduce((sum, v) => sum + v, 0);
}

export function hasActivity(data: Pick<MetricsResponse, "totals" | "daily">): boolean {
  const { launches, trades, volumeUsd, feesUsd } = data.totals;
  return launches > 0 || trades > 0 || (volumeUsd ?? 0) > 0 || (feesUsd ?? 0) > 0;
}

export function formatUsdMetric(value: number | null | undefined, compact = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "$0.00";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (compact) {
    if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  }
  if (abs >= 0.01) {
    return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

export function formatUsdDelta(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "24h unavailable";
  if (value === 0) return "$0.00 in 24h";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatUsdMetric(value, true)} in 24h`;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return Math.trunc(value).toLocaleString("en-US");
}

export function formatTokenAmount(raw: string | null | undefined, maxDecimals = 4): string {
  if (raw === null || raw === undefined) return "—";
  const trimmed = raw.trim();
  if (!trimmed) return "—";
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return trimmed;
  if (num === 0) return "0";
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return num.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (abs >= 1) return num.toLocaleString("en-US", { maximumFractionDigits: Math.min(maxDecimals, 4) });
  if (abs >= 0.0001) return num.toLocaleString("en-US", { maximumFractionDigits: Math.max(maxDecimals, 4) });
  return "<0.0001";
}

export function formatPercent(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/\.?0+$/, "")}%`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return isoDate;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatTimestamp(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  let date: Date;
  if (typeof value === "number") {
    const ms = value > 1e12 ? value : value * 1000;
    date = new Date(ms);
  } else if (/^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    date = new Date(n > 1e12 ? n : n * 1000);
  } else {
    date = new Date(value);
  }
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function shortenHash(hash: string, start = 6, end = 4): string {
  if (!hash) return "—";
  if (hash.length <= start + end + 2) return hash;
  return `${hash.slice(0, start)}…${hash.slice(-end)}`;
}

export function sortAssetsByFees(assets: AssetMetricRow[]): AssetMetricRow[] {
  return [...assets].sort((a, b) => {
    const aUsd = a.feesUsd;
    const bUsd = b.feesUsd;
    if (aUsd !== null && bUsd !== null && aUsd !== bUsd) return bUsd - aUsd;
    if (aUsd !== null && bUsd === null) return -1;
    if (aUsd === null && bUsd !== null) return 1;
    const aRaw = Number(a.fees);
    const bRaw = Number(b.fees);
    if (Number.isFinite(aRaw) && Number.isFinite(bRaw) && aRaw !== bRaw) return bRaw - aRaw;
    return a.symbol.localeCompare(b.symbol);
  });
}
