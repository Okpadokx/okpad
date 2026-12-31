"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { formatQuote, shortAddr } from "@/lib/format";
import type { TokenRow, TradeTapeItem } from "@/lib/rpc";
import { isTradingContract } from "@/lib/tradingContracts";

const MAX_TRADES = 12;
const keyOf = (trade: TradeTapeItem) => trade.txHash + trade.token + trade.kind + trade.tokens;

/**
 * One line with the newest trades of the listed coins, from the trades the page already reads. The line has a fixed
 * height, so nothing below moves when trades arrive. While someone points at it or tabs through it, it holds still.
 */
export function LiveTrades({ trades, tokens }: { trades: TradeTapeItem[]; tokens: TokenRow[] }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const shown = useRef(trades);
  if (!hover && !focus) shown.current = trades;
  // Looked up on every render, so a coin that was just hidden leaves even while the line holds still.
  const listed = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const rows = shown.current
    .flatMap((trade) => {
      const token = listed.get(trade.token.toLowerCase());
      return token ? [{ trade, token }] : [];
    })
    .slice(0, MAX_TRADES);
  return (
    <div className="-my-1.5 h-7 min-w-0 sm:-my-3" data-testid="live-trades">
      {rows.length > 0 ? (
        <ul
          aria-label="Latest trades"
          className="live-trades flex h-full items-center gap-6 overflow-x-auto text-[13px] text-mute"
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
        >
          {rows.map(({ trade, token }) => (
            <li key={keyOf(trade)} className="live-trade shrink-0">
              <Link href={`/token/${token.address}`} prefetch={false} className="tabular whitespace-nowrap rounded hover:text-ink">
                {isTradingContract(trade.trader) ? null : shortAddr(trade.trader) + " "}
                <span className={trade.kind === "buy" ? "text-emerald" : "text-sell"}>{trade.kind === "buy" ? "bought" : "sold"}</span>{" "}
                <span className="text-ink">{token.symbol}</span> for {formatQuote(trade.okb, token.quoteDecimals)} {token.quoteSymbol}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
