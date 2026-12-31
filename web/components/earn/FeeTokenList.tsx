import { AddressLink } from "@/components/AddressLink";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import type { PoolFees } from "@/lib/earningsReads";
import { aboutUsd, formatDexNumber, formatPoolQuoteLiquidity, formatUsdVolume, quoteUnits } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  const { t } = useLocale();
  return (
    <section aria-labelledby="earn-tokens" data-testid="earn-tokens">
      <h2 id="earn-tokens" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}>
        <T>Your tokens
        {v(tokens.length > 0 ? <span className="font-sans text-xs font-normal text-mute"><T>Your share still in the pool</T></span> : null)}</T>
      </h2>
      {tokens.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{ready ? t("No tokens pay fees to this wallet yet.") : t("Loading your tokens…")}</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line">
          {tokens.map((token) => {
            const key = token.address.toLowerCase();
            const yours = token.feeRecipient.toLowerCase() === account.toLowerCase();
            return (
              <li key={token.address} className="flex items-center justify-between gap-4 py-3">
                <TokenLabel token={token}>
                  <T>{v(token.quoteSymbol)} pair{v(token.volume24hUsd > 0 ? t`, ${formatUsdVolume(token.volume24hUsd)} traded in 24h` : "")}</T>
                </TokenLabel>
                <div className="shrink-0 text-right text-sm">
                  {yours ? (
                    <Waiting token={token} fees={fees ? (fees.get(key) ?? null) : undefined} />
                  ) : paying?.has(key) ? (
                    <span className="text-mute"><T>Paid to holders</T></span>
                  ) : (
                    <span className="text-mute">
                      <T>Paid to <AddressLink address={token.feeRecipient} className="tabular text-ink hover:underline" /></T>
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
  const { t } = useLocale();
  if (fees === undefined) return <span className="text-mute"><T>Checking…</T></span>;
  if (fees === null) return <span className="text-mute"><T>Could not be read</T></span>;
  if (fees.quote === 0n && fees.tokens === 0n) return <span className="text-mute"><T>All collected</T></span>;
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
        <div className="tabular mt-0.5 text-xs text-mute" title={t`Sold for ${token.quoteSymbol} when you collect`}>
          {fees.quote > 0n ? "and " : ""}
          {formatDexNumber(quoteUnits(fees.tokens, token.tokenDecimals), 0)} {token.symbol}
        </div>
      ) : null}
    </>
  );
}
