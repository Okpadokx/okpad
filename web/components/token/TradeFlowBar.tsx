"use client";

import { formatDexNumber, formatRelativeTime, formatUsdVolume } from "@/lib/format";
import { summarizeFlow, tradeFlowUpdateMessage, type FlowTrade } from "@/lib/tradeFlow";
import { T, Tx } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Bought against sold for the trades listed below it. Left out when there are none. */
export function TradeFlowBar({ trades, updateFailed = false, onChainFallback = false, onRetry }: {
  trades: readonly FlowTrade[];
  updateFailed?: boolean;
  onChainFallback?: boolean;
  onRetry?: () => void;
}) {
  const { tx } = useLocale();
  const flow = summarizeFlow(trades);
  const message = onChainFallback && trades.length > 0
    ? "Market service unavailable. Showing recent on-chain trades."
    : tradeFlowUpdateMessage(updateFailed, trades.length > 0);
  const notice = message ? (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-3 text-xs text-mute">
      <span role="status"><Tx text={message} /></span>
      {onRetry ? <button type="button" className="underline hover:text-ink" onClick={onRetry}><Tx text="Retry updates" /></button> : null}
    </div>
  ) : null;
  if (!flow) return notice ? <section aria-label={tx("Trade updates")}>{notice}</section> : null;
  const amount = (value: number) =>
    flow.unit === "usd" ? formatUsdVolume(value) : `${formatDexNumber(value, 4)} ${trades[0]!.quoteSymbol}`;
  const oldest = Math.min(...trades.map((t) => (t.timestamp > 0 ? t.timestamp : Infinity)));
  const headingCount = trades.length === 1 ? tx(en.token_TradeFlowBar.theLastTrade) : tx(`The last ${trades.length} trades`);
  const since = Number.isFinite(oldest) ? tx(`, since ${tx(formatRelativeTime(oldest))}`) : "";
  return (
    <section aria-labelledby="flow-heading" data-testid="trade-flow">
      <h2 id="flow-heading" className="flex flex-wrap items-baseline justify-between gap-x-3 font-display text-sm font-semibold text-ink">
        <T k="token_TradeFlowBar.boughtAndSold" vars={{ v0: headingCount, v1: since }} parts={{ t0: <span className="font-sans text-xs font-normal text-mute" /> }} />
      </h2>
      {notice}
      <div
        className="mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-sm"
        role="img"
        aria-label={tx(`${Math.round(flow.boughtPct)}% of the value traded was bought and ${100 - Math.round(flow.boughtPct)}% was sold`)}
      >
        <span className="bg-emerald" style={{ width: flow.boughtPct + "%" }} />
        <span className="flex-1 bg-sell" />
      </div>
      <div className="mt-2 flex justify-between gap-4 text-[13px]">
        <p>
          <span className="text-emerald"><T k="token_TradeFlowBar.bought" /></span> <span className="tabular font-semibold text-ink">{amount(flow.bought)}</span>{" "}
          <span className="text-mute"><T k="token_TradeFlowBar.in" vars={{ v0: flow.buys }} /></span>
        </p>
        <p className="text-right">
          <span className="text-sell"><T k="token_TradeFlowBar.sold" /></span> <span className="tabular font-semibold text-ink">{amount(flow.sold)}</span>{" "}
          <span className="text-mute"><T k="token_TradeFlowBar.in" vars={{ v0: flow.sells }} /></span>
        </p>
      </div>
    </section>
  );
}
