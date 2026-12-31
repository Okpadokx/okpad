"use client";

import { TokenLabel } from "@/components/earn/TokenLabel";
import { sectionTitle } from "@/components/earn/styles";
import { TokenAge } from "@/components/home/TokenCard";
import { formatDexNumber, formatQuote, formatRelativeTime, quoteUnits } from "@/lib/format";
import type { TokenRow, TradeTapeItem } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const MAX_ROWS = 10;

/** Trades from the last few minutes, then launches, newest first. */
export function ProfileActivity({
  created,
  trades,
  tokens,
  explorer,
  ready,
}: {
  created: TokenRow[];
  trades: TradeTapeItem[];
  tokens: TokenRow[];
  explorer: string;
  ready: boolean;
}) {
  const { tx } = useLocale();
  const byAddress = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const recent = trades.flatMap((trade) => {
    const token = byAddress.get(trade.token.toLowerCase());
    return token ? [{ trade, token }] : [];
  });
  const launches = [...created].sort((a, b) => Number(b.createdAt - a.createdAt)).slice(0, Math.max(0, MAX_ROWS - recent.length));
  return (
    <section aria-labelledby="profile-activity" data-testid="profile-activity" className="min-w-0">
      <h2 id="profile-activity" className={sectionTitle}><T k="profile_ProfileActivity.recentActivity" /></h2>
      {recent.length === 0 && launches.length === 0 ? (
        <p className="mt-2 text-sm text-mute">{ready ? tx(en.profile_ProfileActivity.nothingInTheLastFew) : tx(en.profile_ProfileActivity.loadingActivity)}</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line">
          {recent.map(({ trade, token }) => (
            <li key={trade.txHash + trade.kind + token.address} className="flex items-center justify-between gap-4 py-3">
              <TokenLabel token={token}>
                <span className={trade.kind === "buy" ? "text-emerald" : "text-sell"}>{trade.kind === "buy" ? tx(en.token_TradeFlowBar.bought) : tx(en.token_TradeFlowBar.sold)}</span>{" "}
                <span className="tabular">{formatDexNumber(quoteUnits(trade.tokens, token.tokenDecimals), 0)}</span>
              </TokenLabel>
              <div className="shrink-0 text-right">
                <div className="tabular text-sm text-ink">
                  {formatQuote(trade.okb, token.quoteDecimals)} {token.quoteSymbol}
                </div>
                <a className="tabular text-xs text-mute hover:text-ink hover:underline" href={`${explorer}/tx/${trade.txHash}`} target="_blank" rel="noopener noreferrer">
                  {trade.timestamp ? tx(formatRelativeTime(trade.timestamp)) : tx(en.analytics_BuybackSection.transaction)}
                </a>
              </div>
            </li>
          ))}
          {launches.map((token) => (
            <li key={token.address} className="flex items-center justify-between gap-4 py-3">
              <TokenLabel token={token}><T k="profile_ProfileActivity.launchedWith" vars={{ v0: token.quoteSymbol }} /></TokenLabel>
              <span className="tabular shrink-0 text-xs text-mute">
                <TokenAge createdAt={token.createdAt} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
