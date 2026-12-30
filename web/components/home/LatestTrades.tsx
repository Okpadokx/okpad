"use client";

import Link from "@/components/LocaleLink";
import { AddressLink } from "@/components/AddressLink";
import { formatQuote, formatRelativeTime, shortAddr } from "@/lib/format";
import type { TokenRow, TradeTapeItem } from "@/lib/rpc";
import { isTradingContract } from "@/lib/tradingContracts";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const MAX_ROWS = 6;

/** Swaps from the last few minutes across all tokens. Left out when there are none. */
export function LatestTrades({ trades, tokens, explorer }: { trades: TradeTapeItem[]; tokens: TokenRow[]; explorer: string }) {
  const { tx } = useLocale();
  const byAddress = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const rows = trades.flatMap((trade) => {
    const token = byAddress.get(trade.token.toLowerCase());
    return token ? [{ trade, token }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="latest-trades" data-testid="latest-trades" className="min-w-0">
      <h2 id="latest-trades" className="font-display text-[15px] font-bold tracking-tight text-ink"><T k="home_LatestTrades.latestTrades" /></h2>
      <ul className="mt-3 border-t border-line">
        {rows.slice(0, MAX_ROWS).map(({ trade, token }) => (
          <li
            key={trade.txHash + trade.kind + token.address + trade.tokens}
            data-testid="trade-tape-row"
            className="grid min-w-0 grid-cols-[54px_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 border-b border-line py-2.5 text-[13px] sm:grid-cols-[62px_minmax(0,1fr)_auto_auto]"
          >
            <span className={trade.kind === "buy" ? "font-semibold text-emerald" : "font-semibold text-sell"}>
              {trade.kind === "buy" ? tx(en.token_TradeFlowBar.bought) : tx(en.token_TradeFlowBar.sold)}
            </span>
            <span className="min-w-0 truncate">
              <Link href={`/token/${token.address}`} className="font-semibold text-ink hover:underline">
                {token.symbol}
              </Link>{" "}
              {isTradingContract(trade.trader) ? null : (
                <span className="text-xs text-mute"><T k="home_LatestTrades.by" parts={{ t0: <AddressLink address={trade.trader} className="tabular hover:text-ink" /> }} /></span>
              )}
            </span>
            <span className="tabular shrink-0 font-semibold text-ink">
              {formatQuote(trade.okb, token.quoteDecimals)} {token.quoteSymbol}
            </span>
            <a
              className="tabular col-span-3 text-right text-xs text-mute hover:text-ink sm:col-span-1"
              href={`${explorer}/tx/${trade.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {trade.timestamp ? tx(formatRelativeTime(trade.timestamp)) : shortAddr(trade.txHash)}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
