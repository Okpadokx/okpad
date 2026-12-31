"use client";

import { AddressLink } from "@/components/AddressLink";
import { formatTokens } from "@/lib/format";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export type HolderRow = { address: string; balance: string; pct: number; label: string | null };

export function TopHolders({ holders, top10Pct, loading }: { holders: readonly HolderRow[]; top10Pct: string; loading: boolean }) {
  const { tx } = useLocale();
  return (
    <section aria-labelledby="holders-heading">
      <h2 id="holders-heading" className="flex items-baseline justify-between gap-3 font-display text-sm font-semibold text-ink"><T k="token_TopHolders.topHoldersTop10Hold" vars={{ v0: top10Pct }} parts={{ t0: <span className="font-sans text-xs font-normal text-mute">Top 10 hold {top10Pct}%, without the pool</span> }} /></h2>
      {holders.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{loading ? tx(en.token_TopHolders.loadingHolders) : tx(en.token_TopHolders.noHolderBalancesFound)}</p>
      ) : (
        <ul className="mt-1.5 divide-y divide-white/[0.06] text-[13px]">
          {holders.slice(0, 15).map((holder) => (
            <li key={holder.address} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 truncate">
                <AddressLink address={holder.address} className="tabular text-ink hover:underline" />
                {holder.label ? <span className="ml-2 text-mute">{holder.label}</span> : null}
              </span>
              <span className="tabular shrink-0 text-mute">
                {formatTokens(BigInt(holder.balance), 0)} <span className="ml-2 inline-block w-14 text-right text-ink">{holder.pct.toFixed(2)}%</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
