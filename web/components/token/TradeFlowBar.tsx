import { formatDexNumber, formatRelativeTime, formatUsdVolume } from "@/lib/format";
import { summarizeFlow, tradeFlowUpdateMessage, type FlowTrade } from "@/lib/tradeFlow";

/** Bought against sold for the trades listed below it. Left out when there are none. */
export function TradeFlowBar({
  trades,
  updateFailed = false,
  onRetry,
}: {
  trades: readonly FlowTrade[];
  updateFailed?: boolean;
  onRetry?: () => void;
}) {
  const flow = summarizeFlow(trades);
  const message = tradeFlowUpdateMessage(updateFailed, trades.length > 0);
  if (!flow && !message) return null;
  const notice = message ? (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-3 text-xs text-mute">
      <span role="status">{message}</span>
      {onRetry ? <button type="button" className="underline hover:text-ink" onClick={onRetry}>Retry updates</button> : null}
    </div>
  ) : null;
  if (!flow) return <section aria-label="Trade updates">{notice}</section>;
  const amount = (value: number) =>
    flow.unit === "usd" ? formatUsdVolume(value) : `${formatDexNumber(value, 4)} ${trades[0]!.quoteSymbol}`;
  const oldest = Math.min(...trades.map((t) => (t.timestamp > 0 ? t.timestamp : Infinity)));
  return (
    <section aria-labelledby="flow-heading" data-testid="trade-flow">
      <h2 id="flow-heading" className="flex flex-wrap items-baseline justify-between gap-x-3 font-display text-sm font-semibold text-ink">
        Bought and sold
        <span className="font-sans text-xs font-normal text-mute">
          {trades.length === 1 ? "The last trade" : `The last ${trades.length} trades`}
          {Number.isFinite(oldest) ? `, since ${formatRelativeTime(oldest)}` : ""}
        </span>
      </h2>
      {notice}
      <div
        className="mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-sm"
        role="img"
        aria-label={`${Math.round(flow.boughtPct)}% of the value traded was bought and ${100 - Math.round(flow.boughtPct)}% was sold`}
      >
        <span className="bg-emerald" style={{ width: flow.boughtPct + "%" }} />
        <span className="flex-1 bg-sell" />
      </div>
      <div className="mt-2 flex justify-between gap-4 text-[13px]">
        <p>
          <span className="text-emerald">Bought</span> <span className="tabular font-semibold text-ink">{amount(flow.bought)}</span>{" "}
          <span className="text-mute">in {flow.buys}</span>
        </p>
        <p className="text-right">
          <span className="text-sell">Sold</span> <span className="tabular font-semibold text-ink">{amount(flow.sold)}</span>{" "}
          <span className="text-mute">in {flow.sells}</span>
        </p>
      </div>
    </section>
  );
}
