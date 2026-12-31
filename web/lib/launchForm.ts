import { COIN_BURNER_ENABLED } from "./coinBurner.ts";
import { parseOkb, parseQuoteUnits } from "./format.ts";
import { LAUNCH_FIELD_ORDER, type LaunchField, type LaunchFieldErrors, type LaunchFormInput } from "./formErrors.ts";
import { QUOTE_ASSETS, type QuoteAsset } from "./quotes.ts";

/** Everything the launch form collects, as typed. Kept in one object so steps and the saved draft share it. */
export type FeeTarget = "self" | "other" | "holders" | "burn";

export type LaunchForm = {
  name: string;
  symbol: string;
  description: string;
  image: string;
  quoteId: string;
  preset: number;
  devBuy: string;
  feeTarget: FeeTarget;
  feeRecipient: string;
  taxBps: number;
  twitter: string;
  telegram: string;
  website: string;
};

export const EMPTY_LAUNCH_FORM: LaunchForm = {
  name: "",
  symbol: "",
  description: "",
  image: "",
  quoteId: "OKB",
  preset: 0,
  devBuy: "",
  feeTarget: "self",
  feeRecipient: "",
  taxBps: 0,
  twitter: "",
  telegram: "",
  website: "",
};

export const LAUNCH_STEPS = [
  { id: "token", label: "Token", title: "What are you launching?" },
  { id: "market", label: "Market", title: "Set up the market" },
  { id: "fees", label: "Fees", title: "Fees and links" },
  { id: "review", label: "Review", title: "Check it, then launch" },
] as const;

export type LaunchStepId = (typeof LAUNCH_STEPS)[number]["id"];

const STEP_OF_FIELD: Record<LaunchField, LaunchStepId> = {
  image: "token",
  name: "token",
  symbol: "token",
  description: "token",
  devBuy: "market",
  feeRecipient: "fees",
  twitter: "fees",
  telegram: "fees",
  website: "fees",
};

export function stepIndex(id: LaunchStepId): number {
  return LAUNCH_STEPS.findIndex((step) => step.id === id);
}

export function stepOfField(field: LaunchField): LaunchStepId {
  return STEP_OF_FIELD[field];
}

/** Only the problems that belong to one step, so Continue never complains about a later page. */
export function errorsForStep(errors: LaunchFieldErrors, step: LaunchStepId): LaunchFieldErrors {
  const out: LaunchFieldErrors = {};
  for (const field of LAUNCH_FIELD_ORDER) {
    if (errors[field] && STEP_OF_FIELD[field] === step) out[field] = errors[field];
  }
  return out;
}

export function quoteFor(form: Pick<LaunchForm, "quoteId">): QuoteAsset {
  return QUOTE_ASSETS.find((item) => item.id === form.quoteId) ?? QUOTE_ASSETS[0]!;
}

export function toLaunchInput(form: LaunchForm): LaunchFormInput {
  return {
    name: form.name,
    symbol: form.symbol,
    image: form.image,
    description: form.description,
    twitter: form.twitter,
    telegram: form.telegram,
    website: form.website,
    feeRecipient: form.feeTarget === "other" ? form.feeRecipient : "",
    holderDividends: form.feeTarget === "holders",
    feeRecipientRequired: form.feeTarget === "other",
    devBuy: form.devBuy,
    quote: quoteFor(form),
  };
}

export type LaunchCost = {
  feeOkb: bigint;
  /** First buy in the pair's own units. */
  buyAmount: bigint;
  /** OKB that leaves the wallet, before network gas. */
  totalOkb: bigint;
};

/** What the launch takes from the wallet. Null while the first buy isn't a valid amount. */
export function launchCost(devBuy: string, quote: Pick<QuoteAsset, "kind" | "decimals">, launchFeeOkb: string): LaunchCost | null {
  try {
    const feeOkb = parseOkb(launchFeeOkb);
    const buyAmount = devBuy.trim() ? parseQuoteUnits(devBuy, quote.kind === "okb" ? 18 : quote.decimals) : 0n;
    return { feeOkb, buyAmount, totalOkb: feeOkb + (quote.kind === "okb" ? buyAmount : 0n) };
  } catch {
    return null;
  }
}

/**
 * Share of the supply a first buy gets, from 0 to 1. The whole supply sits in one position that
 * starts at the chosen market cap, so an amount q (after the 1% pool fee) buys q / (q + market cap).
 */
export function firstBuyShare(buyAmount: bigint, startingMarketCap: bigint): number {
  if (buyAmount <= 0n || startingMarketCap <= 0n) return 0;
  const spent = Number(buyAmount) * 0.99;
  return spent / (spent + Number(startingMarketCap));
}

export function formatShare(share: number): string {
  const pct = share * 100;
  if (pct <= 0) return "0%";
  if (pct < 0.01) return "less than 0.01%";
  return "about " + (pct < 1 ? pct.toFixed(2) : pct.toFixed(1)).replace(/\.?0+$/, "") + "%";
}

/* Saved draft ------------------------------------------------------------------------------- */

const DRAFT_KEY = "okpad.launch.draft.v1";
const PENDING_KEY = "okpad.launch.pending.v1";
const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function isEmptyForm(form: LaunchForm): boolean {
  return (Object.keys(EMPTY_LAUNCH_FORM) as (keyof LaunchForm)[]).every((key) => form[key] === EMPTY_LAUNCH_FORM[key]);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** Rebuilds a form from saved data, dropping anything that is missing, the wrong type or no longer offered. */
export function reviveLaunchForm(raw: unknown): LaunchForm {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const quote = QUOTE_ASSETS.find((item) => item.id === row.quoteId) ?? QUOTE_ASSETS[0]!;
  const target = row.feeTarget;
  return {
    name: text(row.name, 64),
    symbol: text(row.symbol, 32),
    description: text(row.description, 1000),
    image: text(row.image, 1000),
    quoteId: quote.id,
    preset: quote.presets.some((item) => item.id === row.preset) ? (row.preset as number) : 0,
    devBuy: text(row.devBuy, 40),
    feeTarget: target === "other" || target === "holders" || (target === "burn" && COIN_BURNER_ENABLED) ? target : "self",
    feeRecipient: text(row.feeRecipient, 64),
    taxBps: [0, 100, 200, 300, 400, 500].includes(row.taxBps as number) ? (row.taxBps as number) : 0,
    twitter: text(row.twitter, 300),
    telegram: text(row.telegram, 300),
    website: text(row.website, 300),
  };
}

export type LaunchDraft = { form: LaunchForm; step: LaunchStepId };

export function readLaunchDraft(storage: StorageLike | null = browserStorage(), nowMs = Date.now()): LaunchDraft | null {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { savedAt?: unknown; form?: unknown; step?: unknown };
    if (typeof saved.savedAt !== "number" || nowMs - saved.savedAt > DRAFT_MAX_AGE_MS) return null;
    const form = reviveLaunchForm(saved.form);
    if (isEmptyForm(form)) return null;
    return { form, step: LAUNCH_STEPS.find((step) => step.id === saved.step)?.id ?? "token" };
  } catch {
    return null;
  }
}

export function writeLaunchDraft(draft: LaunchDraft, storage: StorageLike | null = browserStorage(), nowMs = Date.now()): void {
  try {
    if (isEmptyForm(draft.form)) storage?.removeItem(DRAFT_KEY);
    else storage?.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: nowMs }));
  } catch {
    /* Private windows and full storage: the form still works, it just isn't saved. */
  }
}

export function clearLaunchDraft(storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.removeItem(DRAFT_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * A launch that was sent but not confirmed yet. Saved next to the draft, because a restored form
 * without it would invite someone to launch, and pay, twice.
 */
export type PendingLaunch = { hash: `0x${string}`; account: string; sentAt: number };

/** After this long, a transaction the network has never heard of is treated as dropped. */
export const PENDING_DROP_MS = 30 * 60 * 1000;

export function readPendingLaunch(account: string | null, storage: StorageLike | null = browserStorage()): PendingLaunch | null {
  try {
    const row = JSON.parse(storage?.getItem(PENDING_KEY) ?? "null") as Partial<PendingLaunch> | null;
    if (!row || typeof row.hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(row.hash)) return null;
    if (typeof row.account !== "string" || typeof row.sentAt !== "number") return null;
    if (account && row.account.toLowerCase() !== account.toLowerCase()) return null;
    return row as PendingLaunch;
  } catch {
    return null;
  }
}

export function writePendingLaunch(pending: PendingLaunch | null, storage: StorageLike | null = browserStorage()): void {
  try {
    if (pending) storage?.setItem(PENDING_KEY, JSON.stringify(pending));
    else storage?.removeItem(PENDING_KEY);
  } catch {
    /* The form still blocks a second launch while the page is open. */
  }
}

/* After launch ------------------------------------------------------------------------------ */

export function shareOnXUrl(name: string, symbol: string, tokenUrl: string): string {
  const ticker = symbol.replace(/^\$/, "");
  const message = "I just launched " + name + " ($" + ticker + ") on OKPad, on X Layer.";
  return "https://x.com/intent/post?text=" + encodeURIComponent(message) + "&url=" + encodeURIComponent(tokenUrl);
}
