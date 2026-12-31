import { AddressLink } from "@/components/AddressLink";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import type { PoolFees } from "@/lib/earningsReads";
import { aboutUsd, formatDexNumber, formatPoolQuoteLiquidity, formatUsdVolume, quoteUnits } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";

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
  return (
    <section aria-labelledby="earn-tokens" data-testid="earn-tokens">
      <h2 id="earn-tokens" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}>
        Your tokens
        {tokens.length > 0 ? <span className="font-sans text-xs font-normal text-mute">Your share still in the pool</span> : null}
      </h2>
      {tokens.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{ready ? "No tokens pay fees to this wallet yet." : "Loading your tokens…"}</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line">
          {tokens.map((token) => {
            const key = token.address.toLowerCase();
            const yours = token.feeRecipient.toLowerCase() === account.toLowerCase();
            return (
              <li key={token.address} className="flex items-center justify-between gap-4 py-3">
                <TokenLabel token={token}>
                  {token.quoteSymbol} pair{token.volume24hUsd > 0 ? `, ${formatUsdVolume(token.volume24hUsd)} traded in 24h` : ""}
                </TokenLabel>
                <div className="shrink-0 text-right text-sm">
                  {yours ? (
                    <Waiting token={token} fees={fees ? (fees.get(key) ?? null) : undefined} />
                  ) : paying?.has(key) ? (
                    <span className="text-mute">Paid to holders</span>
                  ) : (
                    <span className="text-mute">
                      Paid to <AddressLink address={token.feeRecipient} className="tabular text-ink hover:underline" />
                    </span>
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
  if (fees === undefined) return <span className="text-mute">Checking…</span>;
  if (fees === null) return <span className="text-mute">Could not be read</span>;
  if (fees.quote === 0n && fees.tokens === 0n) return <span className="text-mute">All collected</span>;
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
        <div className="tabular mt-0.5 text-xs text-mute" title={`Sold for ${token.quoteSymbol} when you collect`}>
          {fees.quote > 0n ? "and " : ""}
          {formatDexNumber(quoteUnits(fees.tokens, token.tokenDecimals), 0)} {token.symbol}
        </div>
      ) : null}
    </>
  );
}
