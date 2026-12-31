"use client";

import { AddressLink } from "@/components/AddressLink";
import { formatDexNumber, formatRelativeTime, formatUsdVolume, shortAddr } from "@/lib/format";
import type { FlowTrade } from "@/lib/tradeFlow";
import { isTradingContract } from "@/lib/tradingContracts";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const MAX_ROWS = 15;

export function TokenTrades({
  trades,
  symbol,
  explorer,
  loading,
}: {
  trades: readonly FlowTrade[];
  symbol: string;
  explorer: string;
  loading: boolean;
}) {
  const { tx } = useLocale();
  return (
    <section aria-labelledby="trades-heading">
      <h2 id="trades-heading" className="font-display text-sm font-semibold text-ink"><T k="token_TokenTrades.recentTrades" /></h2>
      {trades.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{loading ? tx(en.token_TokenTrades.loadingTrades) : tx(en.token_TokenTrades.noRecentTrades)}</p>
      ) : (
        <table className="mt-1.5 w-full text-[13px]">
          <thead className="sr-only">
            <tr>
              <th scope="col"><T k="home_TokenTable.trade" /></th>
              <th scope="col"><T k="token_TokenTrades.value" /></th>
              <th scope="col"><T k="token_TokenTrades.trader" /></th>
              <th scope="col"><T k="token_TokenTrades.timeAndTransaction" /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {trades.slice(0, MAX_ROWS).map((t) => (
              <tr key={t.txHash + t.kind + t.tokenAmount}>
                <td className="py-2.5 pr-2">
                  <span className={t.kind === "buy" ? "text-emerald" : "text-sell"}>{t.kind === "buy" ? tx(en.token_TradeFlowBar.bought) : tx(en.token_TradeFlowBar.sold)}</span>{" "}
                  <span className="tabular text-ink">{formatDexNumber(t.tokenAmount, t.tokenAmount >= 100 ? 0 : 2)}</span>{" "}
                  <span className="hidden text-mute sm:inline">{symbol}</span>
                </td>
                <td className="tabular px-2 py-2.5 text-right text-ink">
                  {t.volumeUsd > 0 ? formatUsdVolume(t.volumeUsd) : `${formatDexNumber(t.quoteAmount, 4)} ${t.quoteSymbol}`}
                  {t.volumeUsd > 0 ? (
                    <span className="hidden text-mute sm:inline"> ({formatDexNumber(t.quoteAmount, 4)} {t.quoteSymbol})</span>
                  ) : null}
                </td>
                <td className="hidden px-2 py-2.5 text-right sm:table-cell">
                  {isTradingContract(t.trader) ? <span className="text-mute">-</span> : <AddressLink address={t.trader} className="tabular text-mute hover:text-ink" />}
                </td>
                <td className="py-2.5 pl-2 text-right">
                  <a
                    className="tabular whitespace-nowrap text-mute hover:text-ink hover:underline"
                    href={`${explorer}/tx/${t.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={"Transaction " + shortAddr(t.txHash)}
                  >
                    {t.timestamp > 0 ? tx(formatRelativeTime(t.timestamp)) : shortAddr(t.txHash)}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
