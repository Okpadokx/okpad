import { needsTradeForm } from "@/lib/quickBuy";
import type { TokenRow } from "@/lib/rpc";

export type QuickBuyAction = { okb: string; busy: boolean; onBuy: (token: TokenRow) => void };

/** "Buy 0.1 OKB", or "Trade" for a coin that always opens the normal form. */
export function QuickBuyButton({ token, action, className = "" }: { token: TokenRow; action: QuickBuyAction; className?: string }) {
  const label = needsTradeForm(token) ? "Trade" : `Buy ${action.okb} OKB`;
  return (
    <button
      type="button"
      data-testid="quick-buy"
      aria-label={`${label}, ${token.name}`}
      disabled={action.busy}
      onClick={() => action.onBuy(token)}
      className={`tabular truncate rounded-lg border border-line px-3 text-xs font-semibold text-ink transition-colors hover:border-chrome hover:text-chrome disabled:cursor-default disabled:opacity-50 ${className}`}
    >
      {label}
    </button>
  );
}
