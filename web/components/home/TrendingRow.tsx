"use client";

import Link from "@/components/LocaleLink";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { Sparkline } from "@/components/home/Sparkline";
import { marketCapText, TokenAge } from "@/components/home/TokenCard";
import { formatUsdVolume } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Top movers of the last 24 hours styled as metallic graded collectible slabs. */
export function TrendingRow({
  tokens,
  sparks = {},
}: {
  tokens: TokenRow[];
  sparks?: Record<string, number[]>;
}) {
  const { t, tx } = useLocale();
  if (tokens.length === 0) return null;
  const top = tokens.slice(0, 3);
  return (
    <section aria-labelledby="trending-heading" data-testid="trending-row" className="min-w-0">
      <h2 id="trending-heading" className="font-display text-sm font-bold tracking-tight text-ink sm:text-[15px]"><T k="home_TrendingRow.topMoversBy24hActivity" parts={{ t0: <span className="ml-1.5 font-sans text-xs font-normal text-mute">by 24h activity</span> }} /></h2>
      <ul className="-mx-3 mt-2 flex snap-x scroll-px-3 gap-2.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-4 sm:mt-3 sm:scroll-px-4 sm:px-4 md:mx-0 md:grid md:grid-cols-3 md:gap-4 md:overflow-visible md:px-0 md:pb-0 [&::-webkit-scrollbar]:hidden">
        {top.map((token, idx) => {
          const spark = sparks[token.address.toLowerCase()];
          return (
            <li key={token.address} className="w-[274px] shrink-0 snap-start md:w-auto">
              <Link
                href={`/token/${token.address}`}
                className="flex h-full flex-col overflow-hidden rounded-[10px] border border-chrome/30 bg-card shadow-slab transition-all hover:-translate-y-0.5 hover:border-chrome focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome"
              >
                <span className="slab-plate flex items-center justify-between border-b border-paper px-2.5 py-1 font-mono text-[10px] font-bold sm:px-3 sm:py-1.5 sm:text-[11px]">
                  <span className="truncate"><T k="home_TrendingRow.n0Pair" vars={{ v0: idx + 1, v1: token.quoteSymbol }} /></span>
                  <span className="shrink-0 pl-2">
                    {token.volume24hUsd > 0 ? `${formatUsdVolume(token.volume24hUsd)} vol` : tx(en.home_TrendingRow.lpLocked)}
                  </span>
                </span>
                <span className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2.5 p-2.5 sm:grid-cols-[88px_minmax(0,1fr)] sm:gap-3.5 sm:p-3">
                  <TokenArtwork
                    address={token.address}
                    image={parseMetadata(token.metadataURI).image}
                    eager
                    className="w-[68px] shrink-0 rounded-md border border-line sm:w-[88px]"
                  />
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="truncate font-display text-[15px] font-bold tracking-tight text-ink sm:text-[17px]">
                        {token.name}
                      </span>
                      <span className="shrink-0 truncate font-mono text-[11px] text-mute">{"$"}{token.symbol}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                      <span className="tabular text-base font-bold text-ink sm:text-[19px]">{marketCapText(token)}</span>
                      <PriceChange value={token.priceChange24hPct} className="text-xs font-semibold sm:text-[13px]" />
                    </span>
                    {spark ? <Sparkline values={spark} className="mt-1.5 h-4 w-full sm:h-5" /> : null}
                    <span className="mt-1.5 hidden justify-between text-[11px] text-mute sm:flex">
                      <span>{token.extraTaxBps > 0 ? t("runtime.pctTax", { v0: token.extraTaxBps / 100 }) : tx(en.home_TrendingRow.n0Tax)}</span>
                      <TokenAge createdAt={token.createdAt} />
                    </span>
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
