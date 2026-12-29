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
      <h2 id="trending-heading" className="font-display text-sm font-semibold text-ink">
        Trending <span className="font-sans font-normal text-mute">by trades in the last 24 hours</span>
      </h2>
      <ul className="-mx-3 mt-2.5 flex snap-x scroll-px-3 gap-2.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-4 sm:scroll-px-4 sm:px-4 [&::-webkit-scrollbar]:hidden">
        {tokens.map((token) => (
          <li key={token.address} className="w-[212px] shrink-0 snap-start">
            <Link
              href={`/token/${token.address}`}
              className="flex items-center gap-3 rounded-xl border border-line bg-card p-2 transition-colors hover:border-white/25"
            >
              <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager className="w-14 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{token.name}</span>
                <span className="tabular mt-0.5 block truncate text-sm font-semibold text-ink">{marketCapText(token)}</span>
                <PriceChange value={token.priceChange24hPct} className="block text-xs" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
