import { parseTradeAmount } from "./format.ts";
import { REPLACED_CODE, SENT_NOT_CONFIRMED_MESSAGE, isGuardRefusal, isRevertError, plainActionError } from "./formErrors.ts";

/** What a trade is waiting for. "sent" means the transaction is out and can no longer be taken back. */
export type TradeStage = "check" | "switch" | "approve" | "approving" | "sign" | "sent";
export type TradeSide = "buy" | "sell";

/** OKB kept back for the network fee. X Layer trades cost far less than this. */
export const GAS_RESERVE_OKB = 5n * 10n ** 14n;

export type AmountCheck = { ok: true; value: bigint; text: string } | { ok: false; message: string };

/**
 * Reads commas the way they were meant: "0,5" is a decimal and "1,234.5" has a thousands comma.
 * "1,000" could be either, so it is never guessed.
 */
function withoutCommas(raw: string): { text: string } | { message: string } {
  const text = raw.replace(/\s/g, "");
  if (!text.includes(",")) return { text };
  if (/^[1-9]\d{0,2}(,\d{3})+\.\d*$/.test(text) || /^[1-9]\d{0,2}(,\d{3}){2,}$/.test(text)) return { text: text.replace(/,/g, "") };
  if (/^[1-9]\d{0,2}(\.\d{3})+,\d+$/.test(text)) return { text: text.replace(/\./g, "").replace(",", ".") };
  const single = /^(\d*),(\d*)$/.exec(text);
  if (!single) return { message: "Write the amount with numbers and one point, for example 1234.5." };
  const [, whole = "", rest = ""] = single;
  if (/^[1-9]\d{0,2}$/.test(whole) && rest.length === 3) {
    return { message: `Did you mean ${whole}${rest} or ${whole}.${rest}? Write it without the comma.` };
  }
  return { text: `${whole}.${rest}` };
}

/** The same reading for a form field: "0,5" becomes "0.5", and "1,000", which could mean two things, stays for the form to ask about. */
export function pointForComma(raw: string): string {
  const plain = withoutCommas(raw);
  return "text" in plain ? plain.text : raw;
}

/** Turns what someone typed into an exact amount, or one sentence that says what to change. */
export function readAmount(raw: string, side: TradeSide, inputDecimals: number, unit: string, payingWithCoin = false): AmountCheck {
  if (!raw.trim()) return { ok: false, message: `Enter how much ${unit} you want to ${side === "buy" ? "spend" : "sell"}.` };
  const plain = withoutCommas(raw);
  if ("message" in plain) return { ok: false, message: plain.message };
  // parseOkb is strict about ".5" and "5.", which are normal things to type.
  const cleaned = plain.text.replace(/^\./, "0.").replace(/\.$/, "");
  if (/^-/.test(cleaned)) return { ok: false, message: "Enter an amount greater than 0." };
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ok: false, message: "Use numbers only, for example 0.1." };
  try {
    const value = parseTradeAmount(cleaned, side, inputDecimals, payingWithCoin);
    if (value <= 0n) return { ok: false, message: "Enter an amount greater than 0." };
    return { ok: true, value, text: cleaned };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/decimal/i.test(message)) return { ok: false, message: `${unit} amounts can have at most ${side === "sell" ? 18 : inputDecimals} decimal places.` };
    if (/too large/i.test(message)) return { ok: false, message: "That amount is too large. Enter a smaller one." };
    return { ok: false, message: "Use numbers only, for example 0.1." };
  }
}

/** Exact decimal text, cut (never rounded up) to a few digits, so a shown maximum can always be typed back. */
export function floorUnits(value: bigint, decimals: number, digits = 6): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0");
  // Keep the first digits that matter when the amount is tiny.
  const lead = whole === 0n ? (/^0*/.exec(fraction)?.[0].length ?? 0) : 0;
  const cut = fraction.slice(0, Math.max(digits, lead ? lead + 3 : 0)).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole.toString();
}

export type Wallet = {
  /** Native OKB, or null when it could not be read. */
  okb: bigint | null;
  /** The pair asset, when paying with it directly. */
  quote: bigint | null;
  token: bigint | null;
};

/** The most OKB someone can spend and still pay the network fee. */
export function maxOkbSpend(okb: bigint): bigint {
  return okb > GAS_RESERVE_OKB ? okb - GAS_RESERVE_OKB : 0n;
}

/** One sentence when the wallet can't cover the trade, or null when it can. Unknown balances never block. */
export function balanceProblem(opts: {
  side: TradeSide;
  value: bigint;
  /** Buying with native OKB, not with the pair asset. */
  native: boolean;
  wallet: Wallet;
  symbol: string;
  quoteSymbol: string;
  quoteDecimals: number;
}): string | null {
  const { side, value, wallet, symbol, quoteSymbol } = opts;
  if (side === "buy" && opts.native) {
    if (wallet.okb === null) return null;
    if (wallet.okb === 0n) return "This wallet has no OKB on X Layer. Add some OKB, then try again.";
    if (value > wallet.okb) return `You have ${floorUnits(wallet.okb, 18)} OKB. Enter less, or add more OKB to this wallet.`;
    if (value > maxOkbSpend(wallet.okb)) {
      const max = maxOkbSpend(wallet.okb);
      return max > 0n
        ? `Leave a little OKB for the network fee. The most you can spend is ${floorUnits(max, 18)} OKB.`
        : "This wallet only has enough OKB for network fees. Add some OKB, then try again.";
    }
    return null;
  }
  if (side === "buy") {
    if (wallet.quote !== null && value > wallet.quote) {
      return wallet.quote === 0n
        ? `This wallet has no ${quoteSymbol} on X Layer. Add some, then try again.`
        : `You have ${floorUnits(wallet.quote, opts.quoteDecimals)} ${quoteSymbol}. Enter less, or add more to this wallet.`;
    }
  } else if (wallet.token !== null && value > wallet.token) {
    return wallet.token === 0n
      ? `This wallet doesn't hold any ${symbol}, so there is nothing to sell.`
      : `You hold ${floorUnits(wallet.token, 18)} ${symbol}. Enter that much or less.`;
  }
  return wallet.okb === 0n ? NO_GAS_MESSAGE : null;
}

export const NO_GAS_MESSAGE = "You need a little OKB in this wallet to pay the network fee. Add some OKB on X Layer, then try again.";
/** Thrown by lib/trade.ts when the pool runs out before the whole amount is sold. */
export const POOL_EMPTY_CODE = "POOL_EMPTY";
/** Thrown by lib/trade.ts when a pool between OKB and the pair coin can't take the whole amount. */
export const ROUTE_EMPTY_CODE = "ROUTE_EMPTY";

export function poolEmptyMessage(symbol: string, payout: string): string {
  return `The pool doesn't have enough ${payout} left to buy that much ${symbol}. Sell a smaller amount, or wait until someone buys.`;
}

/** True when the price got worse than the allowed slippage between the shown quote and the fresh one. */
export function priceMovedAway(shown: bigint, fresh: bigint, slippageBps: number): boolean {
  return shown > 0n && fresh * 10_000n < shown * BigInt(10_000 - slippageBps);
}

function errorText(err: unknown): { codes: number[]; text: string } {
  const codes: number[] = [];
  let text = typeof err === "string" ? err : "";
  let cursor: unknown = err;
  for (let depth = 0; depth < 8 && cursor && typeof cursor === "object"; depth += 1) {
    const row = cursor as { code?: unknown; message?: unknown; details?: unknown; shortMessage?: unknown; cause?: unknown };
    if (row.code !== undefined) codes.push(Number(row.code));
    for (const part of [row.message, row.details, row.shortMessage]) if (typeof part === "string") text += " " + part;
    cursor = row.cause;
  }
  return { codes, text };
}

/** Plain words for a trade that didn't finish: what happened to the money first, then what to do. */
export function tradeErrorMessage(
  err: unknown,
  ctx: { side: TradeSide; symbol: string; payout: string; stage: TradeStage; approved?: boolean },
): string {
  const { side, symbol, stage } = ctx;
  const nothing = side === "buy" ? "Nothing was bought." : "Nothing was sold.";
  if (isGuardRefusal(err)) return err.message;
  const { codes, text } = errorText(err);

  if (text.includes(REPLACED_CODE)) return `The transaction was cancelled or replaced in your wallet. ${nothing}`;
  if (isRevertError(err)) {
    return stage === "approving"
      ? `X Layer didn't accept the approval. ${nothing} You only paid the network fee. Try again.`
      : `The ${side} failed on X Layer, most often because the price moved first. ${nothing} You only paid the network fee. Try again, or allow more slippage.`;
  }
  // Once it is out, no error proves it failed, so never invite a second try.
  if (stage === "sent") return SENT_NOT_CONFIRMED_MESSAGE;
  if (stage === "approving") return "X Layer hasn't confirmed the approval yet. " + nothing + " Wait a minute, then try again.";

  if (codes.includes(4001) || codes.includes(5000) || /user rejected|rejected the request|user denied|cancell?ed by user/i.test(text)) {
    if (stage === "switch") return `Your wallet stayed on another network. Switch it to X Layer to trade. ${nothing}`;
    if (stage === "approve") return `You cancelled the approval in your wallet. ${nothing}`;
    return ctx.approved
      ? `You approved ${side === "buy" ? "the spend" : symbol} but cancelled the ${side}. ${nothing} Next time there is only one step.`
      : `You cancelled the ${side} in your wallet. ${nothing}`;
  }
  if (codes.includes(-32002) || /already pending|request already/i.test(text)) {
    return "Your wallet already has a request open. Open the wallet, answer it, then try again.";
  }
  if (codes.includes(4100) || codes.includes(4900) || /wallet is locked|unauthori[sz]ed|provider is disconnected/i.test(text)) {
    return "Your wallet is locked or disconnected. Open and unlock it, then try again.";
  }
  if (text.includes(POOL_EMPTY_CODE)) return poolEmptyMessage(symbol, ctx.payout);
  if (text.includes(ROUTE_EMPTY_CODE)) return `There isn't enough OKB and pair coin on the way for that amount. ${nothing} Use a smaller amount, or trade in the pair coin instead of OKB.`;
  if (/\bSTF\b|insufficient allowance/i.test(text)) return `The approval didn't come through. ${nothing} Try again and approve it in your wallet.`;
  if (/slippage limit|too little received|\bSlippage\b/i.test(text)) {
    return `The price moved while you were trading, so the ${side} was stopped. ${nothing} Try again, or allow more slippage.`;
  }
  if (/insufficient funds|gas required exceeds/i.test(text)) return NO_GAS_MESSAGE;
  const fallback = `The ${side} didn't go through. ${nothing} Try again in a moment.`;
  if (/contract function|execution reverted|\brevert|unknown RPC|internal error|JSON-?RPC/i.test(text) && !/HTTP request|fetch|timed? ?out|insufficient allowance/i.test(text)) return fallback;
  return plainActionError(err, fallback);
}

/** "You bought 12,400 HCAT for 0.1 OKB." Falls back to plain confirmation when the receipt has no amounts. */
export function tradeDoneMessage(side: TradeSide, tokens: string | null, symbol: string, money: string | null): string {
  if (side === "buy") return tokens ? `You received ${tokens} ${symbol}${money ? ` for ${money}` : ""}.` : `Your ${symbol} buy went through.`;
  return money ? `You received ${money}${tokens ? ` for ${tokens} ${symbol}` : ""}.` : `Your ${symbol} sale went through.`;
}
