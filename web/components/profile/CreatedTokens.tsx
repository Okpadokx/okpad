"use client";

import Link from "@/components/LocaleLink";
import { useMemo, useState } from "react";
import { ghostButton, primaryButton, sectionTitle } from "@/components/earn/styles";
import { TokenCard } from "@/components/home/TokenCard";
import { useSparklines, useWatchlist } from "@/components/home/hooks";
import type { ChainKey } from "@/lib/chains";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const FIRST_ROWS = 10;

/** Launched tokens as the same cards the home page uses, biggest first. */
export function CreatedTokens({ tokens, chainKey, own, ready }: { tokens: TokenRow[]; chainKey: ChainKey; own: boolean; ready: boolean }) {
  const { tx } = useLocale();
  const { watchlist, toggle } = useWatchlist();
  const sparks = useSparklines(chainKey, tokens.length > 0);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => [...tokens].sort((a, b) => b.marketCapUsd - a.marketCapUsd), [tokens]);
  const shown = all ? sorted : sorted.slice(0, FIRST_ROWS);
  return (
    <section aria-labelledby="profile-created" data-testid="profile-created">
      <h2 id="profile-created" className={sectionTitle}><T k="profile_CreatedTokens.tokensLaunched" /></h2>
      {tokens.length === 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-3">
          <p className="text-sm text-mute">{!ready ? tx(en.token_TradeTab.loadingTokens) : own ? tx(en.profile_CreatedTokens.youHaveNotLaunchedA) : tx(en.profile_CreatedTokens.thisWalletHasNotLaunched)}</p>
          {ready && own ? <Link href="/?tab=launch" className={primaryButton}><T k="NotFoundPage.launchAToken" /></Link> : null}
        </div>
      ) : (
        <>
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((token, i) => (
              <TokenCard
                key={token.address}
                token={token}
                spark={sparks[token.address.toLowerCase()]}
                watched={watchlist.includes(token.address.toLowerCase())}
                eager={i < 5}
                onToggleWatch={() => toggle(token.address)}
              />
            ))}
          </ul>
          {shown.length < sorted.length ? (
            <button type="button" className={ghostButton + " mt-4 w-full sm:w-auto"} onClick={() => setAll(true)}><T k="profile_CreatedTokens.showAllTokens" vars={{ v0: sorted.length }} /></button>
          ) : null}
        </>
      )}
    </section>
  );
}
