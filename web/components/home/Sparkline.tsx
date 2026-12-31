"use client";

import { sparkPath } from "@/lib/sparkline";
import { useLocale } from "@/components/LocaleProvider";

const W = 120;
const H = 28;

/** Real 24 hour price line. Callers leave it out when there is no history. */
export function Sparkline({ values, className = "" }: { values: readonly number[]; className?: string }) {
  const { t } = useLocale();
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`block ${up ? "text-emerald" : "text-sell"} ${className}`}
      role="img"
      aria-label={t("runtime.priceOverTheLast24Hours2", { v0: t(up ? "runtime.sparkUp" : "runtime.sparkDown") })}
      data-testid="sparkline"
    >
      <path
        d={sparkPath(values, W, H)}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
