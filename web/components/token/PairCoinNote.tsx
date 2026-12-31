"use client";

import Link from "@/components/LocaleLink";
import { useEffect, useState } from "react";
import { pairCoinOf, pairCoinWarning } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** Shown on the page of a coin that is priced in another OKPad coin. Renders nothing for every other pair. */
export function PairCoinNote({ token }: { token: Pick<TokenRow, "quote" | "quoteUsd"> }) {
  const { t } = useLocale();
  const coin = pairCoinOf(token);
  const address = coin?.address.toLowerCase();
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    fetch("/api/moderation", { signal: AbortSignal.timeout(6_000) })
      .then((res) => (res.ok ? (res.json() as Promise<{ hidden?: string[] }>) : null))
      .then((body) => {
        if (!cancelled) setHidden(Boolean(body?.hidden?.some((row) => row.toLowerCase() === address)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [address]);

  if (!coin) return null;
  return (
    <div className="rounded-lg border border-line px-3.5 py-2.5 text-sm leading-relaxed text-ink" data-testid="pair-coin-note">
      <p>{pairCoinWarning(coin.symbol)}</p>
      <p className="mt-0.5 text-mute">
        {token.quoteUsd > 0
          ? t`Dollar amounts here are estimates, worked out from ${coin.symbol}'s own pool.`
          : t`There is no reliable dollar price for ${coin.symbol} right now, so amounts are shown in ${coin.symbol}.`}{" "}
        <Link className="whitespace-nowrap text-cobalt hover:underline" href={`/token/${coin.address}`}>
          <T>See {v(coin.symbol)}</T>
        </Link>
      </p>
      {hidden ? (
        <p className="mt-0.5 text-mute" data-testid="pair-coin-hidden">
          <T>OKPad took {v(coin.symbol)} off its lists. You can still trade here, but check {v(coin.symbol)} before you buy.</T>
        </p>
      ) : null}
    </div>
  );
}
