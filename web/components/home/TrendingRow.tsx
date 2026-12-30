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
      <h2 id="trending-heading" className="font-display text-base font-bold tracking-tight text-ink">
        Trending <span className="font-sans text-xs font-normal text-mute">by 24h trades</span>
      </h2>
      <ul className="-mx-3 mt-2.5 flex snap-x scroll-px-3 gap-2.5 overflow-x-auto px-3 pb-1.5 [scrollbar-width:none] sm:-mx-4 sm:scroll-px-4 sm:px-4 [&::-webkit-scrollbar]:hidden">
        {tokens.map((token, idx) => (
          <li key={token.address} className="w-[224px] shrink-0 snap-start">
            <Link
              href={`/token/${token.address}`}
              className={`flex items-center gap-3 rounded-xl border bg-card p-2.5 shadow-card transition-all hover:-translate-y-0.5 hover:border-cta/60 ${idx === 0 ? "border-cta/50" : "border-line"}`}
            >
              <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager className="w-14 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-bold text-cta">#{idx + 1}</span>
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
