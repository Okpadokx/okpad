"use client";

import Link from "@/components/LocaleLink";
import { PriceChange } from "@/components/PriceChange";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import { formatDexNumber, formatUsdVolume, quoteUnits } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function Holdings({ rows, partial, own }: { rows: { token: TokenRow; balance: bigint }[] | null; partial: boolean; own: boolean }) {
  const { tx } = useLocale();
  const value = (row: { token: TokenRow; balance: bigint }) => quoteUnits(row.balance, row.token.tokenDecimals) * row.token.priceUsd;
  const sorted = [...(rows ?? [])].sort((a, b) => value(b) - value(a));
  return (
    <section aria-labelledby="profile-holdings" data-testid="profile-holdings" className="min-w-0">
      <h2 id="profile-holdings" className={sectionTitle}><T k="profile_Holdings.holdings" /></h2>
      {rows === null ? (
        <p className="mt-2 text-sm text-mute"><T k="profile_Holdings.checkingBalances" /></p>
      ) : sorted.length === 0 && !partial ? (
        <p className="mt-2 text-sm text-mute">
          {own ? tx(en.profile_Holdings.youDonTHoldAny) : tx(en.profile_Holdings.thisWalletHoldsNoOkpad)}
          {own ? <Link href="/" className="text-cobalt hover:underline"><T k="profile_Holdings.exploreTokens" /></Link> : null}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line">
          {sorted.map((row) => (
            <li key={row.token.address} className="flex items-center justify-between gap-4 py-3">
              <TokenLabel token={row.token}>
                <span className="tabular">{formatDexNumber(quoteUnits(row.balance, row.token.tokenDecimals), 0)}</span> {row.token.symbol}
              </TokenLabel>
              <div className="shrink-0 text-right">
                {row.token.priceUsd > 0 ? <div className="tabular text-sm font-semibold text-ink">{formatUsdVolume(value(row))}</div> : <div className="text-xs text-mute"><T k="profile_Holdings.noPriceYet" /></div>}
                <PriceChange value={row.token.priceChange24hPct} className="text-xs" />
              </div>
            </li>
          ))}
        </ul>
      )}
      {partial ? <p className="mt-2 text-[13px] text-sell"><T k="profile_Holdings.someBalancesCouldNotBe" /></p> : null}
    </section>
  );
}
