"use client";

import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { formatUsdVolume } from "@/lib/format";
import { quoteKind } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Tokens that pay their creator fees to this wallet, busiest first. */
export function FeeTokens({ tokens }: { tokens: TokenRow[] }) {
  const { tx } = useLocale();
  const rows = [...tokens].sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0));
  return (
    <section aria-labelledby="profile-fees" data-testid="profile-fees">
      <h2 id="profile-fees" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}><T k="profile_FeeTokens.feesEarnedByTokenLast" parts={{ t0: <span className="font-sans text-xs font-normal text-mute">Last 24 hours, estimated from volume</span> }} /></h2>
      <ul className="mt-2 grid gap-x-14 border-t border-line lg:grid-cols-2">
        {rows.map((token) => (
          <li key={token.address} className="flex items-center justify-between gap-4 border-b border-white/[0.06] py-3">
            <TokenLabel token={token}><T k="profile_FeeTokens.paidIn" vars={{ v0: quoteKind(token.quote) !== "okb" ? token.quoteSymbol || tx(en.profile_FeeTokens.thePairAsset) : tx(en.HolderDividendsPanel.okb) }} /></TokenLabel>
            <div className="shrink-0 text-right">
              {token.volume24hUsd > 0 ? (
                <>
                  <div className="tabular text-sm font-semibold text-ink">~{formatUsdVolume(creatorFeeOnVolume(token.volume24hUsd, POOL_FEE, CREATOR_BPS))}</div>
                  <div className="tabular text-xs text-mute"><T k="profile_FeeTokens.traded" vars={{ v0: formatUsdVolume(token.volume24hUsd) }} /></div>
                </>
              ) : (
                <span className="text-sm text-mute"><T k="profile_FeeTokens.noTrades" /></span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
