import { formatPctChange } from "@/lib/format";

/** 24 hour change in green or red. Shows nothing when there is no figure. */
export function PriceChange({ value, className = "" }: { value: number | null | undefined; className?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const tone = value > 0 ? "text-emerald" : value < 0 ? "text-sell" : "text-mute";
  const text =
    Math.abs(value) >= 1_000
      ? (value > 0 ? "+" : "-") + Math.abs(Math.round(value)).toLocaleString("en-US") + "%"
      : formatPctChange(value);
  return <span className={`tabular ${tone} ${className}`}>{text}</span>;
}
