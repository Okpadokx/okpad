import Link from "next/link";
import { AddressLink } from "@/components/AddressLink";
import { formatQuote, formatRelativeTime, shortAddr } from "@/lib/format";
import type { TokenRow, TradeTapeItem } from "@/lib/rpc";

const MAX_ROWS = 9;

/** Swaps from the last few minutes across all tokens. Left out when there are none. */
export function LatestTrades({ trades, tokens, explorer }: { trades: TradeTapeItem[]; tokens: TokenRow[]; explorer: string }) {
  const byAddress = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const rows = trades.flatMap((trade) => {
    const token = byAddress.get(trade.token.toLowerCase());
    return token ? [{ trade, token }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="latest-trades" data-testid="latest-trades">
      <h2 id="latest-trades" className="font-display text-base font-bold tracking-tight text-ink">Latest trades</h2>
      <ul className="mt-2.5 grid gap-x-8 rounded-lg border-[1.5px] border-ink bg-card px-4 shadow-card sm:grid-cols-2 lg:grid-cols-3">
        {rows.slice(0, MAX_ROWS).map(({ trade, token }) => (
          <li key={trade.txHash + trade.kind} data-testid="trade-tape-row" className="min-w-0 border-b border-ink/10 py-2.5 text-[13px] last:border-b-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className={trade.kind === "buy" ? "font-semibold text-emerald" : "font-semibold text-sell"}>{trade.kind === "buy" ? "Bought" : "Sold"}</span>{" "}
                <Link href={`/token/${token.address}`} className="font-semibold text-ink hover:underline">{token.symbol}</Link>
              </span>
              <span className="tabular shrink-0 font-semibold text-ink">
                {formatQuote(trade.okb, token.quoteDecimals)} {token.quoteSymbol}
              </span>
            </div>
            <div className="mt-0.5 flex justify-between gap-2 text-xs text-mute">
              <span>
                by <AddressLink address={trade.trader} className="tabular hover:text-ink" />
              </span>
              <a className="tabular hover:text-ink" href={`${explorer}/tx/${trade.txHash}`} target="_blank" rel="noopener noreferrer">
                {trade.timestamp ? formatRelativeTime(trade.timestamp) : shortAddr(trade.txHash)}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
