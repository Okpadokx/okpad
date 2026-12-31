import Link from "next/link";
import type { Address } from "viem";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { WatchButton } from "@/components/WatchButton";
import { QuickBuyButton, type QuickBuyAction } from "@/components/home/QuickBuyButton";
import { Sparkline } from "@/components/home/Sparkline";
import { marketCapText, TokenAge } from "@/components/home/TokenCard";
import { aboutUsd, formatPoolQuoteLiquidity, tokenPriceText, volumeText } from "@/lib/format";
import { tradeCount } from "@/lib/homeFeed";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";

const head = "px-3 py-2 text-right font-normal";
const cell = "px-3 py-2.5 text-right tabular";

/** Dense list for traders. Narrow screens drop the columns that the token page repeats. */
export function TokenTable({
  tokens,
  sparks,
  watchlist,
  onToggleWatch,
  onTrade,
  quickBuy,
}: {
  tokens: TokenRow[];
  sparks: Record<string, number[]>;
  watchlist: string[];
  onToggleWatch: (address: string) => void;
  onTrade: (address: Address) => void;
  /** Null while quick buy is off. */
  quickBuy: QuickBuyAction | null;
}) {
  const anySpark = tokens.some((t) => sparks[t.address.toLowerCase()]);
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-card">
      <table className="w-full table-fixed text-sm md:table-auto">
        <thead className="border-b border-line text-xs text-mute">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-normal">Token</th>
            <th scope="col" className={head + " w-[34%] md:w-auto"}>Market cap</th>
            <th scope="col" className={head + " hidden md:table-cell"}>Price</th>
            <th scope="col" className={head + " hidden sm:table-cell"}>24h</th>
            <th scope="col" className={head + " hidden sm:table-cell"}>24h volume</th>
            <th scope="col" className={head + " hidden lg:table-cell"}>24h trades</th>
            <th scope="col" className={head + " hidden lg:table-cell"}>Liquidity in pool</th>
            {anySpark ? <th scope="col" className={head + " hidden lg:table-cell"}>Last 24h</th> : null}
            <th scope="col" className={`hidden md:table-cell ${quickBuy ? "w-[164px]" : "w-[116px]"}`}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {tokens.map((token) => {
            const key = token.address.toLowerCase();
            const liquidity = formatPoolQuoteLiquidity(token.poolQuoteBalance, token.quoteDecimals, token.quoteSymbol, token.quoteUsd);
            return (
              <tr key={token.address} data-testid="token-card" className="hover:bg-white/[0.025]">
                <td className="px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} className="w-10 shrink-0 rounded-lg" />
                    <div className="min-w-0">
                      <Link href={`/token/${token.address}`} data-testid="token-ticker" className="block truncate font-medium text-ink hover:underline md:max-w-[220px]">
                        {token.name} <span className="font-normal text-mute">{token.symbol}</span>
                      </Link>
                      <div className="mt-0.5 truncate text-xs text-mute">
                        {token.quoteSymbol} pair{token.extraTaxBps > 0 ? `, ${token.extraTaxBps / 100}% tax` : ""}, <TokenAge createdAt={token.createdAt} />
                      </div>
                    </div>
                  </div>
                </td>
                <td className={cell + " font-semibold text-ink"}>
                  {marketCapText(token)}
                  <span className="block text-xs font-normal sm:hidden">
                    <PriceChange value={token.priceChange24hPct} />
                  </span>
                  {quickBuy ? <QuickBuyButton token={token} action={quickBuy} className="mt-1.5 h-9 max-w-full md:hidden" /> : null}
                </td>
                <td className={cell + " hidden md:table-cell"}>{tokenPriceText(token)}</td>
                <td className={cell + " hidden sm:table-cell"}>
                  <PriceChange value={token.priceChange24hPct} />
                </td>
                <td className={cell + " hidden sm:table-cell"}>{volumeText(token.volume24hUsd, token.txns24h.buys + token.txns24h.sells)}</td>
                <td className={cell + " hidden lg:table-cell"}>{tradeCount(token)}</td>
                <td className={cell + " hidden lg:table-cell"} data-testid="token-liquidity">
                  {liquidity.value}
                  {liquidity.usd ? <span className="block text-xs text-mute">{aboutUsd(token) + liquidity.usd}</span> : null}
                </td>
                {anySpark ? (
                  <td className="hidden px-3 py-2.5 lg:table-cell">
                    {sparks[key] ? <Sparkline values={sparks[key]!} className="ml-auto h-7 w-[88px]" /> : null}
                  </td>
                ) : null}
                <td className="hidden pr-3 md:table-cell">
                  <div className="flex items-center justify-end gap-1">
                    <WatchButton name={token.name} watched={watchlist.includes(key)} onToggle={() => onToggleWatch(token.address)} />
                    {quickBuy ? (
                      <QuickBuyButton token={token} action={quickBuy} className="h-8" />
                    ) : (
                      <button
                        type="button"
                        data-testid="token-trade"
                        aria-label={"Trade " + token.name}
                        className="h-8 rounded-lg border border-line px-3 text-xs font-semibold text-ink hover:border-chrome hover:text-chrome"
                        onClick={() => onTrade(token.address)}
                      >
                        Trade
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
