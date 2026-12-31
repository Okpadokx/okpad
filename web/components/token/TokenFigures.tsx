"use client";

import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { formatUsdVolume, volumeText } from "@/lib/format";
import type { PoolReserves } from "@/lib/poolReserves";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";

/** Volume, trades, holders and creator earnings under the chart. */
export function TokenFigures({
  volume24hUsd,
  txns24h,
  partial24h = false,
  holderCount,
  holderCountComplete,
  top10Pct,
  paysHolders,
  pool,
}: {
  volume24hUsd: number;
  txns24h: { buys: number; sells: number };
  /** The totals count only the trades OKPad found, so there may be more. */
  partial24h?: boolean;
  holderCount: number | null;
  holderCountComplete: boolean;
  top10Pct: string;
  paysHolders: boolean;
  pool: PoolReserves | null;
}) {
  const { t, tx } = useLocale();
  const trades = txns24h.buys + txns24h.sells;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" data-testid="token-figures">
      <Figure term={t("home_TokenTable.n24hVolume")} value={tx(volumeText(volume24hUsd, trades)) + (partial24h && volume24hUsd > 0 ? "+" : "")} note={partial24h ? t("runtime.foundSoFar") : undefined} />
      <Figure term={t("home_TokenTable.n24hTrades")} value={String(trades) + (partial24h ? "+" : "")} note={t("runtime.buysSells", { v0: txns24h.buys, v1: txns24h.sells })} />
      <Figure
        term={t("runtime.holdersLabel")}
        value={holderCount === null ? t("token_TokenFigures.unknown") : `${holderCount.toLocaleString("en-US")}${holderCountComplete ? "" : "+"}`}
        note={holderCount === null ? undefined : holderCount === 0 ? t("runtime.nobodyHoldsItRightNow") : holderCountComplete ? t("runtime.top10Hold", { v0: top10Pct }) : t("runtime.foundSoFarTop10Hold", { v0: top10Pct })}
      />
      <Figure
        term={paysHolders ? t("token_TokenFigures.feesForHolders24h") : t("leaderboard_LeaderboardView.creatorEarned24h")}
        value={volume24hUsd > 0 || trades === 0 ? "~" + formatUsdVolume(creatorFeeOnVolume(volume24hUsd, POOL_FEE, CREATOR_BPS)) : t("token_TokenFigures.unknown")}
        note={t("runtime.ofThePoolFeeEstimatedFrom", { v0: CREATOR_BPS / 100, v1: POOL_FEE / 10_000 })}
      />
      {pool ? (
        <div className="col-span-full border-t border-white/[0.06] pt-4" data-testid="pool-reserves">
          <dt className="text-[13px] text-mute"><T k="token_TokenFigures.inThePool" /></dt>
          <dd className="mt-0.5 text-[15px] leading-relaxed text-ink">
            <T k="token_TokenFigures.and" vars={{ v0: pool.quote, v1: pool.tokens, v2: "" }} parts={{ t0: <span className="tabular" />, t1: <span className="tabular" /> }} />
            {pool.total ? <span className="text-mute"><T k="runtime.inTotalAtTheCurrentPrice" vars={{ v0: pool.total }} /></span> : null}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function Figure({ term, value, note }: { term: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-mute">{term}</dt>
      <dd className="tabular mt-0.5 truncate text-lg font-semibold text-ink">{value}</dd>
      {note ? <dd className="mt-0.5 text-xs leading-snug text-mute">{note}</dd> : null}
    </div>
  );
}
