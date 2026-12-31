/** Quick buy on the coin list: the saved settings, and when a buy has to go through the normal form instead. */
import { HIGH_PRICE_IMPACT_BPS } from "./tradeMath.ts";
import { pointForComma, readAmount } from "./tradeChecks.ts";

export type QuickBuySettings = { on: boolean; okb: string; slippage: string };

export const QUICK_BUY_AMOUNTS = ["0.05", "0.1", "0.5", "1"];
/** Only small values. Anything wider belongs in the form, where the least you get is on screen before you press Buy. */
export const QUICK_BUY_SLIPPAGES = ["0.5", "1", "2", "5"];
export const QUICK_BUY_OFF: QuickBuySettings = { on: false, okb: "0.1", slippage: "1" };

const KEY = "okpad.quick-buy.v1";

/** A typed amount as plain text, or null when it can't be bought with. */
export function quickBuyAmount(raw: string): string | null {
  const read = readAmount(pointForComma(raw), "buy", 18, "OKB");
  return read.ok ? read.text : null;
}

export function readQuickBuy(): QuickBuySettings {
  try {
    const row = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<Record<keyof QuickBuySettings, unknown>> | null;
    if (!row || typeof row !== "object") return QUICK_BUY_OFF;
    return {
      on: row.on === true,
      okb: (typeof row.okb === "string" && quickBuyAmount(row.okb)) || QUICK_BUY_OFF.okb,
      slippage: QUICK_BUY_SLIPPAGES.includes(row.slippage as string) ? (row.slippage as string) : QUICK_BUY_OFF.slippage,
    };
  } catch {
    return QUICK_BUY_OFF;
  }
}

export function saveQuickBuy(settings: QuickBuySettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage is blocked: the choice lasts until the page closes */
  }
}

/**
 * Coins that never get a one-tap buy, because their own page or form says something to read first:
 * a warning about the name, a token tax, or a price that was not read yet.
 */
export function needsTradeForm(token: { brandWarning?: unknown; extraTaxBps: number; unread?: true }): boolean {
  return Boolean(token.brandWarning) || token.extraTaxBps > 0 || token.unread === true;
}

export type QuickBuyFacts = {
  /** Null while the copycat check runs, "unknown" when it could not be done. */
  copycat: boolean | "unknown" | null;
  quoteOut: bigint;
  quoteFailed: boolean;
  priceImpactBps: number | null;
  /** The price could not be compared with the pool in time. */
  late: boolean;
};

/** What a quick buy does next. "buy" only ever comes with a clean copycat check, a price and a small price impact. */
export function quickBuyNext(facts: QuickBuyFacts): "wait" | "warned" | "form" | "failed" | "buy" {
  if (facts.copycat === true || facts.copycat === "unknown") return "warned";
  if (facts.quoteFailed) return "failed";
  if (facts.priceImpactBps !== null && facts.priceImpactBps > HIGH_PRICE_IMPACT_BPS) return "form";
  if (facts.copycat === false && facts.quoteOut > 0n && facts.priceImpactBps !== null) return "buy";
  return facts.late ? "form" : "wait";
}
