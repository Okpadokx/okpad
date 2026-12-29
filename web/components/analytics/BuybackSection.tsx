"use client";

import { CHAINS } from "@/lib/chains";
import type { BuybackMetrics } from "./types";
import {
  formatPercent,
  formatTimestamp,
  formatTokenAmount,
  formatUsdMetric,
  shortenHash,
} from "./formatters";

export function BuybackSection({ buyback }: { buyback: BuybackMetrics }) {
  const explorer = CHAINS.mainnet.explorer;
  const pctClamped =
    buyback.percentSupplyBurned !== null && Number.isFinite(buyback.percentSupplyBurned)
      ? Math.max(0, Math.min(100, buyback.percentSupplyBurned))
      : 0;

  return (
    <section className="border-t border-line pt-7" aria-labelledby="buyback-burn-heading">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h2 id="buyback-burn-heading" className="font-display text-lg font-semibold tracking-tight text-ink">
            Buyback &amp; Burn
          </h2>
          <p className="mt-1 text-xs text-mute">
            20% of trading fees fund buybacks sent to the 0x…dEaD burn address.
          </p>
        </div>
        {buyback.active && buyback.mainToken ? (
          <a
            href={explorer + "/address/" + buyback.mainToken}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs text-mute transition-colors hover:text-[#00E38A]"
          >
            Token {shortenHash(buyback.mainToken)} ↗
          </a>
        ) : null}
      </div>

      {!buyback.active ? (
        <div className="mt-4 border border-line bg-[#090C11] px-4 py-4">
          <p className="text-sm font-medium text-ink">Buybacks start when the official token launches.</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">
            Protocol buyback fees are already accumulating in the on-chain reserve below. Once the official OKPad token
            is live, buybacks and burns will execute automatically against this reserve.
          </p>
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-px border border-line bg-white/[0.08] sm:grid-cols-3 lg:grid-cols-5">
        <div className="bg-[#06080B] p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Reserve</div>
          <div className="tabular mt-2 text-lg font-semibold text-ink sm:text-xl">
            {formatUsdMetric(buyback.reserveUsd)}
          </div>
          <div className="mt-1 text-[11px] text-mute">
            {buyback.active ? "Ready for execution" : "Accumulating on-chain"}
          </div>
        </div>

        <div className="bg-[#06080B] p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Amount Spent</div>
          <div className="tabular mt-2 text-lg font-semibold text-ink sm:text-xl">
            {buyback.active ? formatUsdMetric(buyback.spentUsd) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-mute">Cumulative buybacks</div>
        </div>

        <div className="bg-[#06080B] p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Tokens Bought</div>
          <div className="tabular mt-2 text-lg font-semibold text-ink sm:text-xl">
            {buyback.active ? formatTokenAmount(buyback.tokensBought) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-mute">Total repurchased</div>
        </div>

        <div className="bg-[#06080B] p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Tokens Burned</div>
          <div className={"tabular mt-2 text-lg font-semibold sm:text-xl " + (buyback.active ? "text-[#00E38A]" : "text-mute")}>
            {buyback.active ? formatTokenAmount(buyback.tokensBurned) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-mute">Sent to 0x…dEaD</div>
        </div>

        <div className="col-span-2 bg-[#06080B] p-4 sm:col-span-1">
          <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Supply Burned</div>
          <div className="tabular mt-2 text-lg font-semibold text-ink sm:text-xl">
            {buyback.active ? formatPercent(buyback.percentSupplyBurned, 2) : "—"}
          </div>
          <div className="mt-2 h-1 w-full bg-white/[0.08]" aria-hidden="true">
            <div
              className="h-full bg-[#00E38A] transition-all"
              style={{ width: (buyback.active ? pctClamped : 0) + "%" }}
            />
          </div>
          {buyback.active && buyback.circulatingSupply ? (
            <div className="tabular mt-1.5 text-[11px] text-mute">
              Circulating: {formatTokenAmount(buyback.circulatingSupply)}
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-mute">Of 1B original supply</div>
          )}
        </div>
      </div>

      {buyback.active ? (
        <div className="mt-6">
          <h3 className="text-xs font-medium uppercase tracking-[0.14em] text-mute">Recent Buybacks</h3>

          {buyback.recent.length === 0 ? (
            <p className="mt-3 border-t border-line py-4 text-xs text-mute">No buyback executions recorded yet.</p>
          ) : (
            <>
              <div className="mt-2 hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-y border-line text-[11px] uppercase tracking-[0.12em] text-mute">
                    <tr>
                      <th className="py-2.5 pr-4 font-medium">Time</th>
                      <th className="py-2.5 pr-4 text-right font-medium">Spent</th>
                      <th className="py-2.5 pr-4 text-right font-medium">Tokens Burned</th>
                      <th className="py-2.5 text-right font-medium">Transaction</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {buyback.recent.map((row) => (
                      <tr key={row.txHash} className="transition-colors hover:bg-white/[0.02]">
                        <td className="py-3 pr-4 text-xs text-mute">{formatTimestamp(row.timestamp)}</td>
                        <td className="tabular py-3 pr-4 text-right text-ink">
                          {formatTokenAmount(row.spent)} <span className="text-mute">{row.spentSymbol}</span>
                        </td>
                        <td className="tabular py-3 pr-4 text-right font-medium text-[#00E38A]">
                          {formatTokenAmount(row.tokensBurned)}
                        </td>
                        <td className="py-3 text-right">
                          <a
                            href={explorer + "/tx/" + row.txHash}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs text-mute transition-colors hover:text-[#00E38A]"
                          >
                            {shortenHash(row.txHash)} ↗
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="mt-2 divide-y divide-white/[0.06] border-y border-line md:hidden">
                {buyback.recent.map((row) => (
                  <li key={row.txHash} className="py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="tabular text-sm font-medium text-[#00E38A]">
                        {formatTokenAmount(row.tokensBurned)} burned
                      </span>
                      <a
                        href={explorer + "/tx/" + row.txHash}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-xs text-mute hover:text-[#00E38A]"
                      >
                        {shortenHash(row.txHash)} ↗
                      </a>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2 text-xs text-mute">
                      <span className="tabular">
                        Spent {formatTokenAmount(row.spent)} {row.spentSymbol}
                      </span>
                      <span>{formatTimestamp(row.timestamp)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
