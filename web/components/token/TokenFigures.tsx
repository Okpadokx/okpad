import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { formatUsdVolume, volumeText } from "@/lib/format";
import type { PoolReserves } from "@/lib/poolReserves";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  const { t } = useLocale();
  const share = `${CREATOR_BPS / 100}% of the ${POOL_FEE / 10_000}% pool fee, estimated from volume`;
  const trades = txns24h.buys + txns24h.sells;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" data-testid="token-figures">
      <Figure term={t("24h volume")} value={volumeText(volume24hUsd, trades) + (partial24h && volume24hUsd > 0 ? "+" : "")} note={partial24h ? t("Found so far") : undefined} />
      <Figure term={t("24h trades")} value={String(trades) + (partial24h ? "+" : "")} note={t`${txns24h.buys} buys, ${txns24h.sells} sells`} />
      <Figure
        term={t("Holders")}
        value={holderCount === null ? t("Unknown") : `${holderCount.toLocaleString("en-US")}${holderCountComplete ? "" : "+"}`}
        note={holderCount === null ? undefined : holderCount === 0 ? t("Nobody holds it right now") : holderCountComplete ? t`Top 10 hold ${top10Pct}%` : t`Found so far. Top 10 hold ${top10Pct}%`}
      />
      <Figure
        term={paysHolders ? t("Fees for holders, 24h") : t("Creator earned, 24h")}
        value={volume24hUsd > 0 || trades === 0 ? "~" + formatUsdVolume(creatorFeeOnVolume(volume24hUsd, POOL_FEE, CREATOR_BPS)) : t("Unknown")}
        note={share}
      />
      {pool ? (
        <div className="col-span-full border-t border-white/[0.06] pt-4" data-testid="pool-reserves">
          <dt className="text-[13px] text-mute"><T>In the pool</T></dt>
          <dd className="mt-0.5 text-[15px] leading-relaxed text-ink">
            <T><span className="tabular">{v(pool.quote)}</span> and <span className="tabular">{v(pool.tokens)}</span>
            {v(pool.total ? <span className="text-mute"><T>, {v(pool.total)} in total at the current price</T></span> : null)}</T>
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
