import Link from "next/link";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { marketCapText } from "@/components/home/TokenCard";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";

/** Busiest tokens of the last 24 hours. The whole row is left out when nothing has traded. */
export function TrendingRow({ tokens }: { tokens: TokenRow[] }) {
  if (tokens.length === 0) return null;
  return (
    <section aria-labelledby="trending-heading" data-testid="trending-row" className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="trending-heading" className="font-display text-base font-bold tracking-tight text-ink">
          Trending <span className="font-sans text-xs font-normal text-mute">by 24h trades</span>
        </h2>
      </div>
      <ul className="-mx-3 mt-2.5 flex snap-x scroll-px-3 gap-3 overflow-x-auto px-3 pb-2 [scrollbar-width:none] sm:-mx-4 sm:scroll-px-4 sm:px-4 [&::-webkit-scrollbar]:hidden">
        {tokens.map((token, idx) => (
          <li key={token.address} className="w-[224px] shrink-0 snap-start">
            <Link
              href={`/token/${token.address}`}
              className="flex items-center gap-3 rounded-lg border-[1.5px] border-ink bg-card p-2 shadow-print-sm transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-card"
            >
              <TokenArtwork
                address={token.address}
                image={parseMetadata(token.metadataURI).image}
                eager
                className="w-14 shrink-0 rounded-md border border-ink/20"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-bold text-mute">#{idx + 1}</span>
                  <span className="truncate font-display text-sm font-bold text-ink">{token.name}</span>
                </span>
                <span className="tabular mt-0.5 block truncate text-sm font-bold text-ink">{marketCapText(token)}</span>
                <PriceChange value={token.priceChange24hPct} className="block text-xs font-semibold" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
