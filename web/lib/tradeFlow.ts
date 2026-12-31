/** Bought against sold for the trades OKPad has loaded for a token. */
export type FlowTrade = {
  txHash: string;
  kind: "buy" | "sell";
  trader: string;
  tokenAmount: number;
  quoteAmount: number;
  quoteSymbol: string;
  volumeUsd: number;
  timestamp: number;
};

export type TradeFlow = {
  buys: number;
  sells: number;
  bought: number;
  sold: number;
  /** Whether the totals are in US dollars or in the quote asset. */
  unit: "usd" | "quote";
  /** Share of the traded value that was bought, 0 to 100. */
  boughtPct: number;
};

export function summarizeFlow(trades: readonly FlowTrade[]): TradeFlow | null {
  if (trades.length === 0) return null;
  // Mixing priced and unpriced trades would skew the bar, so dollars are used only when all have a price.
  const unit = trades.every((t) => t.volumeUsd > 0) ? "usd" : "quote";
  const total = (kind: "buy" | "sell") =>
    trades.filter((t) => t.kind === kind).reduce((sum, t) => sum + (unit === "usd" ? t.volumeUsd : t.quoteAmount), 0);
  const bought = total("buy");
  const sold = total("sell");
  if (!(bought + sold > 0)) return null;
  const buys = trades.filter((t) => t.kind === "buy").length;
  return { buys, sells: trades.length - buys, bought, sold, unit, boughtPct: (bought / (bought + sold)) * 100 };
}

/** Trades of the last 24 hours among the ones OKPad has loaded. `usd` is null when one of them has no price. */
export function seenIn24h(trades: readonly FlowTrade[], nowSeconds: number): { buys: number; sells: number; usd: number | null } {
  const recent = trades.filter((t) => t.timestamp >= nowSeconds - 86_400);
  const buys = recent.filter((t) => t.kind === "buy").length;
  return { buys, sells: recent.length - buys, usd: recent.every((t) => t.volumeUsd > 0) ? recent.reduce((sum, t) => sum + t.volumeUsd, 0) : null };
}

/** On-chain swaps in the shape the token page lists, with amounts in the pair's own units. */
export function flowTradeFromSwap(
  swap: { txHash: string; kind: "buy" | "sell"; trader: string; okb: bigint; tokens: bigint; timestamp?: number },
  token: { quoteDecimals: number; quoteSymbol: string; quoteUsd: number; tokenDecimals: number },
): FlowTrade {
  const quoteAmount = Number(swap.okb) / 10 ** token.quoteDecimals;
  return {
    txHash: swap.txHash,
    kind: swap.kind,
    trader: swap.trader,
    tokenAmount: Number(swap.tokens) / 10 ** token.tokenDecimals,
    quoteAmount,
    quoteSymbol: token.quoteSymbol,
    volumeUsd: token.quoteUsd > 0 ? quoteAmount * token.quoteUsd : 0,
    timestamp: swap.timestamp ?? 0,
  };
}

/** Creator share of the pool fee on a day's volume, in dollars. */
export function creatorFeeOnVolume(volumeUsd: number, poolFee: number, creatorBps: number): number {
  return volumeUsd > 0 ? (volumeUsd * poolFee * creatorBps) / (1_000_000 * 10_000) : 0;
}

/** Explain a failed refresh without presenting cached trades as current. */
export function tradeFlowUpdateMessage(failed: boolean, hasTrades: boolean): string | null {
  if (!failed) return null;
  return hasTrades
    ? "Trade updates are unavailable. Showing the last available trades."
    : "Trade updates are unavailable.";
}
