import { formatDexNumber, formatRelativeTime, formatUsdVolume } from "@/lib/format";
import { summarizeFlow, type FlowTrade } from "@/lib/tradeFlow";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** Bought against sold for the trades listed below it. Left out when there are none. */
export function TradeFlowBar({ trades }: { trades: readonly FlowTrade[] }) {
  const { t } = useLocale();
  const flow = summarizeFlow(trades);
  if (!flow) return null;
  const amount = (value: number) =>
    flow.unit === "usd" ? formatUsdVolume(value) : `${formatDexNumber(value, 4)} ${trades[0]!.quoteSymbol}`;
  const oldest = Math.min(...trades.map((t) => (t.timestamp > 0 ? t.timestamp : Infinity)));
  return (
    <section aria-labelledby="flow-heading" data-testid="trade-flow">
      <h2 id="flow-heading" className="flex flex-wrap items-baseline justify-between gap-x-3 font-display text-sm font-semibold text-ink">
        <T>Bought and sold
        <span className="font-sans text-xs font-normal text-mute">
          {v(trades.length === 1 ? t("The last trade") : t`The last ${trades.length} trades`)}
          {v(Number.isFinite(oldest) ? t`, since ${formatRelativeTime(oldest)}` : "")}
        </span></T>
      </h2>
      <div
        className="mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-sm"
        role="img"
        aria-label={t`${Math.round(flow.boughtPct)}% of the value traded was bought and ${100 - Math.round(flow.boughtPct)}% was sold`}
      >
        <span className="bg-emerald" style={{ width: flow.boughtPct + "%" }} />
        <span className="flex-1 bg-sell" />
      </div>
      <div className="mt-2 flex justify-between gap-4 text-[13px]">
        <p>
          <span className="text-emerald"><T>Bought</T></span> <span className="tabular font-semibold text-ink">{amount(flow.bought)}</span>{" "}
          <span className="text-mute">in {flow.buys}</span>
        </p>
        <p className="text-right">
          <span className="text-sell"><T>Sold</T></span> <span className="tabular font-semibold text-ink">{amount(flow.sold)}</span>{" "}
          <span className="text-mute">in {flow.sells}</span>
        </p>
      </div>
    </section>
  );
}
