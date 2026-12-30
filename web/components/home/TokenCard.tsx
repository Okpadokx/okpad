import Link from "next/link";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { WatchButton } from "@/components/WatchButton";
import { Sparkline } from "@/components/home/Sparkline";
import { formatQuote, formatRelativeTime, formatUsdCompact } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";

/** Market cap in dollars, or in the pair's own asset when no dollar price is known. */
export function marketCapText(token: TokenRow): string {
  return token.marketCapUsd > 0
    ? formatUsdCompact(token.marketCapUsd)
    : `${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`;
}

export function TokenAge({ createdAt }: { createdAt: bigint }) {
  const seconds = Number(createdAt);
  if (!(seconds > 0)) return null;
  return (
    <time dateTime={new Date(seconds * 1000).toISOString()} suppressHydrationWarning>
      {formatRelativeTime(seconds)}
    </time>
  );
}

export function TokenCard({
  token,
  spark,
  watched,
  eager,
  onToggleWatch,
}: {
  token: TokenRow;
  spark?: number[];
  watched: boolean;
  eager: boolean;
  onToggleWatch: () => void;
}) {
  return (
    <li className="relative min-w-0" data-testid="token-card">
      <Link
        href={`/token/${token.address}`}
        className="flex h-full flex-col overflow-hidden rounded-lg border-[1.5px] border-ink bg-card shadow-card transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-print-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <div className="border-b-[1.5px] border-ink bg-raised">
          <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager={eager} className="w-full" />
        </div>
        <span className="flex flex-1 flex-col px-3 pb-3 pt-2.5">
          <span className="flex min-w-0 items-baseline justify-between gap-1.5" data-testid="token-ticker">
            <span className="truncate font-display text-[15px] font-bold tracking-tight text-ink">{token.name}</span>
            <span className="max-w-[42%] shrink-0 truncate font-mono text-[11px] font-medium uppercase text-mute">{token.symbol}</span>
          </span>
          <span className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="tabular text-[19px] font-bold leading-6 text-ink">
              <span className="sr-only">Market cap </span>
              {marketCapText(token)}
            </span>
            <PriceChange value={token.priceChange24hPct} className="text-[13px] font-semibold" />
          </span>
          {spark ? <Sparkline values={spark} className="mt-2.5 h-7 w-full" /> : null}
          <span className="mt-auto flex flex-wrap justify-between gap-x-2 border-t border-ink/10 pt-2 text-[11px] font-medium text-mute">
            <span>
              {token.quoteSymbol} pair{token.extraTaxBps > 0 ? ` · ${token.extraTaxBps / 100}% tax` : ""}
            </span>
            <TokenAge createdAt={token.createdAt} />
          </span>
        </span>
      </Link>
      <WatchButton
        name={token.name}
        watched={watched}
        onToggle={onToggleWatch}
        className="absolute right-2 top-2 border border-ink/25 bg-card/90 text-ink shadow-sm hover:border-ink"
      />
    </li>
  );
}
