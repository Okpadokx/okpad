"use client";

import { CHAINS } from "@/lib/chains";
import type { BuybackMetrics } from "./types";
import { formatPercent, formatTimestamp, formatTokenAmount, formatUsdMetric, shortenHash } from "./formatters";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const link = "tabular rounded text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta";

/** One plain sentence until OKPad has a token to buy back, figures and transactions after that. */
export function BuybackSection({ buyback }: { buyback: BuybackMetrics }) {
  const { tx } = useLocale();
  const explorer = CHAINS.mainnet.explorer;
  const waiting = (buyback.reserveUsd ?? 0) > 0 ? formatUsdMetric(buyback.reserveUsd) : null;
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby="buybacks">
      <h2 id="buybacks" className="font-display text-lg font-semibold tracking-tight text-ink"><T k="analytics_BuybackSection.buybacks" /></h2>
      {!buyback.active ? (
        <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute" data-testid="buyback-waiting"><T k="analytics_BuybackSection.notRunningYetOkpadHas" vars={{ v0: waiting ? tx(`${waiting} is waiting in the fee contract.`) : tx(en.analytics_BuybackSection.theBuybackShareOfFuture) }} /></p>
      ) : (
        <>
          <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute"><T k="analytics_BuybackSection.theBuybackShareOfThe" vars={{ v0: buyback.mainToken ? (
              <>
                {" "}(<a className={link} href={`${explorer}/address/${buyback.mainToken}`} target="_blank" rel="noopener noreferrer">{shortenHash(buyback.mainToken)}</a>)
              </>
            ) : null }} /></p>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
            <Figure term="Spent so far" value={formatUsdMetric(buyback.spentUsd)} />
            <Figure term="Waiting to be spent" value={formatUsdMetric(buyback.reserveUsd)} />
            <Figure term="Tokens burned" value={formatTokenAmount(buyback.tokensBurned)} />
            <Figure term="Share of supply burned" value={formatPercent(buyback.percentSupplyBurned, 2)} />
          </dl>
          {buyback.recent.length > 0 ? (
            <table className="mt-5 w-full text-sm">
              <thead className="border-b border-line text-xs text-mute">
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left font-normal"><T k="analytics_BuybackSection.when" /></th>
                  <th scope="col" className="py-2 pr-3 text-right font-normal"><T k="analytics_BuybackSection.spent" /></th>
                  <th scope="col" className="py-2 pr-3 text-right font-normal"><T k="analytics_BuybackSection.burned" /></th>
                  <th scope="col" className="hidden py-2 text-right font-normal sm:table-cell"><T k="analytics_BuybackSection.transaction" /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {buyback.recent.map((row) => (
                  <tr key={row.txHash}>
                    <td className="py-3 pr-3">
                      <a className={link.replace("tabular ", "")} href={`${explorer}/tx/${row.txHash}`} target="_blank" rel="noopener noreferrer">
                        {formatTimestamp(row.timestamp)}
                      </a>
                    </td>
                    <td className="tabular py-3 pr-3 text-right text-ink">{formatTokenAmount(row.spent)} {row.spentSymbol}</td>
                    <td className="tabular py-3 pr-3 text-right text-ink">{formatTokenAmount(row.tokensBurned)}</td>
                    <td className="tabular hidden py-3 text-right text-mute sm:table-cell">{shortenHash(row.txHash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-4 text-sm text-mute"><T k="analytics_BuybackSection.noBuybackHasRunYet" /></p>
          )}
        </>
      )}
    </section>
  );
}

function Figure({ term, value }: { term: string; value: string }) {
  const { tx } = useLocale();
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-mute">{tx(term)}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-ink">{value}</dd>
    </div>
  );
}
