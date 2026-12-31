"use client";

import { AddressLink } from "@/components/AddressLink";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import type { PoolFees } from "@/lib/earningsReads";
import { aboutUsd, formatDexNumber, formatPoolQuoteLiquidity, formatUsdVolume, quoteUnits } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Tokens this wallet launched or is paid for, with the fees that still sit in each pool. */
export function FeeTokenList({
  tokens,
  account,
  fees,
  paying,
  ready,
}: {
  tokens: TokenRow[];
  account: string;
  fees: Map<string, PoolFees | null> | null;
  /** Tokens that pay their holders, or null while that is being read. */
  paying: Set<string> | null;
  ready: boolean;
}) {
  const { tx } = useLocale();
  return (
    <section aria-labelledby="earn-tokens" data-testid="earn-tokens">
      <h2 id="earn-tokens" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}><T k="earn_FeeTokenList.yourTokens" vars={{ v0: tokens.length > 0 ? <span className="font-sans text-xs font-normal text-mute">Your share still in the pool</span> : null }} /></h2>
      {tokens.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{ready ? tx(en.earn_FeeTokenList.noTokensPayFeesTo) : tx(en.earn_FeeTokenList.loadingYourTokens)}</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line">
          {tokens.map((token) => {
            const key = token.address.toLowerCase();
            const yours = token.feeRecipient.toLowerCase() === account.toLowerCase();
            return (
              <li key={token.address} className="flex items-center justify-between gap-4 py-3">
                <TokenLabel token={token}><T k="earn_FeeTokenList.pair" vars={{ v0: token.quoteSymbol, v1: token.volume24hUsd > 0 ? `, ${tx(`${formatUsdVolume(token.volume24hUsd)} traded in 24h`)}` : "" }} /></TokenLabel>
                <div className="shrink-0 text-right text-sm">
                  {yours ? (
                    <Waiting token={token} fees={fees ? (fees.get(key) ?? null) : undefined} />
                  ) : paying?.has(key) ? (
                    <span className="text-mute"><T k="earn_FeeTokenList.paidToHolders" /></span>
                  ) : (
                    <span className="text-mute"><T k="earn_FeeTokenList.paidTo" parts={{ t0: <AddressLink address={token.feeRecipient} className="tabular text-ink hover:underline" /> }} /></span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Undefined while loading, null when the pool could not be read. */
function Waiting({ token, fees }: { token: TokenRow; fees: PoolFees | null | undefined }) {
  const { tx } = useLocale();
  if (fees === undefined) return <span className="text-mute"><T k="earn_FeeTokenList.checking" /></span>;
  if (fees === null) return <span className="text-mute"><T k="earn_FeeTokenList.couldNotBeRead" /></span>;
  if (fees.quote === 0n && fees.tokens === 0n) return <span className="text-mute"><T k="earn_FeeTokenList.allCollected" /></span>;
  const quote = formatPoolQuoteLiquidity(fees.quote, token.quoteDecimals, token.quoteSymbol, token.quoteUsd);
  return (
    <>
      {fees.quote > 0n ? (
        <div className="tabular font-semibold text-ink">
          {quote.value}
          {quote.usd ? <span className="ml-2 hidden font-normal text-mute sm:inline">{aboutUsd(token) + quote.usd}</span> : null}
        </div>
      ) : null}
      {fees.tokens > 0n ? (
        <div className="tabular mt-0.5 text-xs text-mute" title={tx(`Sold for ${token.quoteSymbol} when you collect`)}>
          {fees.quote > 0n ? "and " : ""}
          {formatDexNumber(quoteUnits(fees.tokens, token.tokenDecimals), 0)} {token.symbol}
        </div>
      ) : null}
    </>
  );
}
