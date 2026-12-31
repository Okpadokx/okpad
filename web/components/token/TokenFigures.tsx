import { QuoteLogo } from "@/components/QuoteLogo";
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
  quoteSymbol,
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
  quoteSymbol?: string;
}) {
  const trades = txns24h.buys + txns24h.sells;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" data-testid="token-figures">
      <Figure term="24h volume" value={volumeText(volume24hUsd, trades) + (partial24h && volume24hUsd > 0 ? "+" : "")} note={partial24h ? "Found so far" : undefined} />
      <Figure term="24h trades" value={String(trades) + (partial24h ? "+" : "")} note={`${txns24h.buys} buys, ${txns24h.sells} sells`} />
      <Figure
        term="Holders"
        value={holderCount === null ? "Unknown" : `${holderCount.toLocaleString("en-US")}${holderCountComplete ? "" : "+"}`}
        note={holderCount === null ? undefined : holderCount === 0 ? (holderCountComplete ? "Nobody holds it right now" : "No holders found so far") : holderCountComplete ? `Top 10 hold ${top10Pct}%` : `Found so far. Top 10 hold ${top10Pct}%`}
      />
      <Figure
        term={paysHolders ? "Fees for holders, 24h" : "Creator earned, 24h"}
        value={volume24hUsd > 0 || trades === 0 ? "~" + formatUsdVolume(creatorFeeOnVolume(volume24hUsd, POOL_FEE, CREATOR_BPS)) : "Unknown"}
        note="Estimated from trading volume"
      />
      {pool ? (
        <div className="col-span-full border-t border-white/[0.06] pt-4" data-testid="pool-reserves">
          <dt className="text-[13px] text-mute">In the pool</dt>
          <dd className="mt-0.5 text-[15px] leading-relaxed text-ink">
            <QuoteLogo symbol={quoteSymbol} size={14} className="mr-1" />
            <span className="tabular">{pool.quote}</span> and <span className="tabular">{pool.tokens}</span>
            {pool.total ? <span className="text-mute">, {pool.total} in total at the current price</span> : null}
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
