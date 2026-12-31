"use client";

import { pageTitle } from "@/components/earn/styles";
import { totalUsd, usdOf, type AssetAmount } from "@/lib/earnings";
import { formatQuote, formatUsdVolume } from "@/lib/format";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** The total ready to claim. In dollars when every asset has a price, otherwise asset by asset. */
export function ClaimSummary({
  rows,
  usdPrices,
  loading,
  failed,
  note,
  compact = false,
}: {
  rows: AssetAmount[];
  usdPrices: Record<string, number>;
  loading: boolean;
  failed: boolean;
  note: string | null;
  /** Without the page title, inside another page. */
  compact?: boolean;
}) {
  const { tx } = useLocale();
  const total = totalUsd(rows, usdPrices);
  const amount = (row: AssetAmount) => `${formatQuote(row.amount, row.decimals)} ${row.symbol}`;
  const single = rows.length === 1 ? rows[0]! : null;
  const headline = single ? amount(single) : total !== null ? formatUsdVolume(total) : null;
  return (
    <div className="min-w-0" data-testid="earn-summary">
      {compact ? null : <h1 id="earn-heading" className={pageTitle + " mb-4"}><T k="earn_ClaimSummary.yourEarnings" /></h1>}
      <p className="text-[13px] text-mute"><T k="earn_ClaimSummary.creatorFeesReadyToClaim" /></p>
      {rows.length === 0 ? (
        <p className="mt-1 text-xl font-semibold text-ink">{loading ? tx(en.earn_FeeTokenList.checking) : failed ? tx(en.earn_FeeTokenList.couldNotBeRead) : tx(en.earn_DividendList.nothingToClaimYet)}</p>
      ) : (
        <>
          {headline ? <p className={"tabular mt-1 font-semibold leading-tight tracking-tight text-ink " + (compact ? "text-2xl sm:text-[28px]" : "text-[32px] sm:text-[44px]")}>{headline}</p> : null}
          {single ? (
            total !== null ? <p className="tabular mt-0.5 text-sm text-mute">{formatUsdVolume(total)}</p> : null
          ) : (
            <ul className={"flex flex-wrap gap-x-6 gap-y-1 " + (headline ? "mt-2 text-sm" : "mt-1.5 text-xl font-semibold")} data-testid="claimable-assets">
              {rows.map((row) => {
                const usd = usdOf(row, usdPrices);
                return (
                  <li key={row.symbol} className="tabular text-ink">
                    {amount(row)}
                    {usd !== null ? <span className="font-normal text-mute"> {formatUsdVolume(usd)}</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {note ? <p className="mt-2 max-w-lg text-[13px] leading-relaxed text-mute">{tx(note)}</p> : null}
      {failed ? <p className="mt-2 text-[13px] text-sell"><T k="earn_ClaimSummary.someBalancesCouldNotBe" /></p> : null}
    </div>
  );
}
