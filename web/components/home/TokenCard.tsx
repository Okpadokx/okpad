import Link from "next/link";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { WatchButton } from "@/components/WatchButton";
import { QuickBuyButton, type QuickBuyAction } from "@/components/home/QuickBuyButton";
import { Sparkline } from "@/components/home/Sparkline";
import { aboutUsd, formatQuote, formatRelativeTime, formatUsdCompact } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";

/** Market cap in dollars, or in the pair's own asset when no dollar price is known. */
export function marketCapText(token: TokenRow): string {
  return token.marketCapUsd > 0
    ? aboutUsd(token) + formatUsdCompact(token.marketCapUsd)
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
  quickBuy = null,
}: {
  token: TokenRow;
  spark?: number[];
  watched: boolean;
  eager: boolean;
  onToggleWatch: () => void;
  /** Null while quick buy is off. */
  quickBuy?: QuickBuyAction | null;
}) {
  return (
    <li className={`relative min-w-0 ${quickBuy ? "flex flex-col gap-1.5" : ""}`} data-testid="token-card">
      <Link
        href={`/token/${token.address}`}
        className="flex h-full min-h-0 flex-1 flex-col rounded-[10px] border border-line bg-card p-1.5 shadow-card transition-all hover:-translate-y-0.5 hover:border-chrome/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome sm:p-2"
      >
        <span className="block overflow-hidden rounded-md border border-white/[0.08] bg-raised">
          <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager={eager} className="w-full" />
        </span>
        <span className="flex flex-1 flex-col px-1 pb-0.5 pt-2">
          <span className="flex min-w-0 items-baseline justify-between gap-1.5" data-testid="token-ticker">
            <span className="truncate font-display text-[14px] font-bold tracking-tight text-ink">{token.name}</span>
            <span className="max-w-[42%] shrink-0 truncate font-mono text-[11px] text-mute">{"$"}{token.symbol}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="tabular text-[16px] font-bold leading-6 text-ink sm:text-[17px]">
              <span className="sr-only">Market cap </span>
              {marketCapText(token)}
            </span>
            <PriceChange value={token.priceChange24hPct} className="text-xs font-semibold" />
          </span>
          {spark ? <Sparkline values={spark} className="mt-2 h-5 w-full sm:h-6" /> : null}
          <span className="mt-auto flex flex-wrap justify-between gap-x-2 border-t border-white/[0.06] pt-2 text-[11px] text-mute">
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
        className="absolute right-2.5 top-2.5 bg-paper/75 sm:right-3 sm:top-3"
      />
      {quickBuy ? <QuickBuyButton token={token} action={quickBuy} className="h-10 w-full shrink-0 bg-card sm:h-9" /> : null}
    </li>
  );
}
