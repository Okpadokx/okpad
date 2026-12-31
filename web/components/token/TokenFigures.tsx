"use client";

import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { formatUsdVolume, volumeText } from "@/lib/format";
import type { PoolReserves } from "@/lib/poolReserves";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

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
  const { tx } = useLocale();
  const share = `${CREATOR_BPS / 100}% of the ${POOL_FEE / 10_000}% pool fee, estimated from volume`;
  const trades = txns24h.buys + txns24h.sells;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" data-testid="token-figures">
      <Figure term="24h volume" value={tx(volumeText(volume24hUsd, trades)) + (partial24h && volume24hUsd > 0 ? "+" : "")} note={partial24h ? "Found so far" : undefined} />
      <Figure term="24h trades" value={String(trades) + (partial24h ? "+" : "")} note={tx(`${txns24h.buys} buys, ${txns24h.sells} sells`)} />
      <Figure
        term="Holders"
        value={holderCount === null ? tx(en.token_TokenFigures.unknown) : `${holderCount.toLocaleString("en-US")}${holderCountComplete ? "" : "+"}`}
        note={holderCount === null ? undefined : holderCountComplete ? tx(`Top 10 hold ${top10Pct}%`) : tx(`Found so far. Top 10 hold ${top10Pct}%`)}
      />
      <Figure
        term={paysHolders ? tx(en.token_TokenFigures.feesForHolders24h) : tx(en.leaderboard_LeaderboardView.creatorEarned24h)}
        value={volume24hUsd > 0 || trades === 0 ? "~" + formatUsdVolume(creatorFeeOnVolume(volume24hUsd, POOL_FEE, CREATOR_BPS)) : tx(en.token_TokenFigures.unknown)}
        note={tx(share)}
      />
      {pool ? (
        <div className="col-span-full border-t border-white/[0.06] pt-4" data-testid="pool-reserves">
          <dt className="text-[13px] text-mute"><T k="token_TokenFigures.inThePool" /></dt>
          <dd className="mt-0.5 text-[15px] leading-relaxed text-ink"><T k="token_TokenFigures.and" vars={{ v0: pool.quote, v1: pool.tokens, v2: pool.total ? <span className="text-mute">, {pool.total} in total at the current price</span> : null }} parts={{ t0: <span className="tabular">{pool.quote}</span>, t1: <span className="tabular">{pool.tokens}</span> }} /></dd>
        </div>
      ) : null}
    </dl>
  );
}

function Figure({ term, value, note }: { term: string; value: string; note?: string }) {
  const { tx } = useLocale();
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-mute">{tx(term)}</dt>
      <dd className="tabular mt-0.5 truncate text-lg font-semibold text-ink">{value}</dd>
      {note ? <dd className="mt-0.5 text-xs leading-snug text-mute">{typeof note === "string" ? tx(note) : note}</dd> : null}
    </div>
  );
}
