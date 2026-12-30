import { isAddress } from "viem";
import { parseQuoteUnits } from "./format.ts";
import {
  encodeMetadata,
  sanitizeLaunchText,
  sanitizeText,
  sanitizeUrl,
  tryNormalizeTelegramLink,
  tryNormalizeWebsite,
  tryNormalizeXLink,
} from "./metadata.ts";

/**
 * Plain-language form validation and error text for the launch form and the
 * other wallet actions. Pure functions so they can be unit tested without a browser.
 */

/** The launch contract refuses metadata longer than this many bytes. */
export const MAX_METADATA_BYTES = 2048;

export type LaunchField =
  | "name"
  | "symbol"
  | "image"
  | "description"
  | "twitter"
  | "telegram"
  | "website"
  | "feeRecipient"
  | "devBuy";

export type LaunchFieldErrors = Partial<Record<LaunchField, string>>;

/** Order the fields appear on the form, so the first problem is the topmost one. */
export const LAUNCH_FIELD_ORDER: readonly LaunchField[] = [
  "image",
  "name",
  "symbol",
  "description",
  "devBuy",
  "feeRecipient",
  "twitter",
  "telegram",
  "website",
];

export type LaunchFormInput = {
  name: string;
  symbol: string;
  image: string;
  description: string;
  twitter: string;
  telegram: string;
  website: string;
  feeRecipient: string;
  holderDividends: boolean;
  /** Set when "Another wallet" is chosen, so a blank address is an error instead of meaning "my wallet". */
  feeRecipientRequired?: boolean;
  devBuy: string;
  quote: { kind: string; symbol: string; decimals: number };
};

function textProblem(raw: string, max: number, label: string, launchText = false): string | null {
  try {
    if (launchText) sanitizeLaunchText(raw, max);
    else sanitizeText(raw, max);
    return null;
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/exceeds/i.test(message)) return label + " can be at most " + max + " characters. Shorten it.";
    return label + " contains characters that aren't allowed (< > or hidden characters). Remove them.";
  }
}

function urlProblem(raw: string, label: string): string | null {
  if (!raw.trim()) return null;
  try {
    sanitizeUrl(raw);
    return null;
  } catch {
    return label + " must start with https:// or ipfs://. Fix it or leave it blank.";
  }
}

/** Returns one short instruction per invalid field. An empty object means the form is valid. */
export function validateLaunchForm(input: LaunchFormInput): LaunchFieldErrors {
  const errors: LaunchFieldErrors = {};
  const strip = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim();

  if (!strip(input.name)) errors.name = "Enter a token name.";
  else {
    const problem = textProblem(input.name, 32, "Name", true);
    if (problem) errors.name = problem;
  }

  if (!strip(input.symbol)) errors.symbol = "Enter a ticker, for example HMM.";
  else {
    const problem = textProblem(input.symbol, 12, "Ticker", true);
    if (problem) errors.symbol = problem;
  }

  const image = urlProblem(input.image, "Image link");
  if (image) errors.image = image;

  const description = textProblem(input.description, 500, "Description");
  if (description) errors.description = description;

  if (input.twitter.trim() && tryNormalizeXLink(input.twitter) === null) {
    errors.twitter = "Enter an X link, like x.com/yourname, a post or community link, or @yourname.";
  }
  if (input.telegram.trim() && tryNormalizeTelegramLink(input.telegram) === null) {
    errors.telegram = "Enter a Telegram link, like t.me/yourname, or @yourname.";
  }
  if (input.website.trim() && tryNormalizeWebsite(input.website) === null) {
    errors.website = "Enter a website, like example.com.";
  }

  if (!errors.image && !errors.description && !errors.twitter && !errors.telegram && !errors.website) {
    const size = new TextEncoder().encode(encodeMetadata(input)).length;
    if (size > MAX_METADATA_BYTES) errors.description = "The description and links are too long to store together. Shorten the description.";
  }

  if (!input.holderDividends && input.feeRecipientRequired && !input.feeRecipient.trim()) {
    errors.feeRecipient = "Enter the wallet address that should earn the creator fees, or choose My wallet.";
  }
  if (!input.holderDividends && input.feeRecipient.trim() && !isAddress(input.feeRecipient.trim())) {
    errors.feeRecipient = "Enter a wallet address starting with 0x, or leave this blank to use your own wallet.";
  }

  const buy = input.devBuy.trim();
  if (buy) {
    try {
      // parseQuoteUnits also accepts ".5" and "5.", which are valid amounts; submit parses the same way.
      const amount = parseQuoteUnits(buy, input.quote.kind === "okb" ? 18 : input.quote.decimals);
      if (amount < 0n) errors.devBuy = "Enter a valid initial buy amount, or leave it blank.";
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      const places = input.quote.kind === "okb" ? 18 : input.quote.decimals;
      errors.devBuy = /decimal/i.test(message)
        ? input.quote.symbol + " amounts can have at most " + places + " decimal places."
        : "Enter the initial buy as a number in " + input.quote.symbol + ", for example 0.1, or leave it blank.";
    }
  }

  return errors;
}

export function firstLaunchErrorField(errors: LaunchFieldErrors): LaunchField | null {
  for (const field of LAUNCH_FIELD_ORDER) {
    if (errors[field]) return field;
  }
  return null;
}

export function countLaunchErrors(errors: LaunchFieldErrors): number {
  return LAUNCH_FIELD_ORDER.filter((field) => Boolean(errors[field])).length;
}

/** True when lib/txGuard.ts stopped a request before the wallet opened. */
export function isGuardRefusal(err: unknown): err is Error {
  return err instanceof Error && err.name === "TxGuardError";
}

/** Turns raw wallet, RPC and contract errors into one plain sentence that says what to do. */
export function plainActionError(err: unknown, fallback: string, quoteSymbol = ""): string {
  // The transaction guard already says what happened in plain words (lib/txGuard.ts).
  if (isGuardRefusal(err)) return err.message;
  const code = typeof err === "object" && err && "code" in err ? Number((err as { code?: number }).code) : undefined;
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const details =
    typeof err === "object" && err && "details" in err ? String((err as { details?: unknown }).details ?? "") : "";
  let causeText = "";
  let cursor: unknown = err;
  for (let depth = 0; depth < 6 && cursor && typeof cursor === "object"; depth++) {
    const row = cursor as { details?: unknown; shortMessage?: unknown; cause?: unknown };
    if (typeof row.details === "string") causeText += " " + row.details;
    if (typeof row.shortMessage === "string") causeText += " " + row.shortMessage;
    cursor = row.cause;
  }
  const text = raw + " " + details + " " + causeText;

  if (isReplacedError(err) || text.includes("TX_REPLACED")) return REPLACED_MESSAGE;
  if (code === 4001 || /user rejected|rejected the request|denied/i.test(text)) {
    return "You cancelled the request in your wallet. Nothing was sent.";
  }
  if (/NotActivated/i.test(text)) {
    return quoteSymbol && quoteSymbol !== "OKB"
      ? "Launches paired with " + quoteSymbol + " aren't available right now. Nothing was sent. Choose OKB as the pair, or try again later."
      : "This action isn't available right now. Nothing was sent. Try again later.";
  }
  if (/insufficient funds|gas required exceeds/i.test(text)) {
    return "Your wallet doesn't have enough OKB to pay for this. Add some OKB and try again.";
  }
  if (/Switch the wallet|chain mismatch|does not match the target chain|Unrecognized chain/i.test(text)) {
    return "Switch your wallet to X Layer (chain 196) and try again.";
  }
  if (/waitfortransactionreceipt|waiting for transaction/i.test(text) && /timed? ?out|timeout/i.test(text)) {
    return SENT_NOT_CONFIRMED_MESSAGE;
  }
  if (/timed? ?out|timeout/i.test(text)) {
    return "The network or your wallet took too long to answer. Check your wallet and connection, then try again.";
  }
  if (/HTTP request failed|fetch failed|Failed to fetch|network error|ECONNREFUSED/i.test(text)) {
    return "Couldn't reach the X Layer network. Check your connection and try again.";
  }
  if (/insufficient allowance/i.test(text)) {
    return "The token approval didn't go through. Try again and approve it in your wallet.";
  }
  const first = raw.split("\n")[0]?.trim() ?? "";
  if (!first) return fallback;
  // Hide raw technical dumps (long viem errors, hex blobs) behind the plain fallback.
  if (first.length > 160 || /0x[0-9a-f]{16,}/i.test(first) || /^(Transaction creation failed|An unknown RPC error)/i.test(first)) {
    return fallback;
  }
  return first;
}

/** Shown when a transaction was broadcast but X Layer has not confirmed it yet. Never invites a retry. */
export const SENT_NOT_CONFIRMED_MESSAGE =
  "Your transaction was sent but X Layer hasn't confirmed it yet. It may still go through. Check your wallet activity or the X Layer explorer before trying again, so you don't send it twice.";

/** True when the wallet cancelled a sent transaction or replaced it with a different one (see waitForSuccessfulReceipt). */
export function isReplacedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return raw.includes("TX_REPLACED");
}

/** Shown when the wallet cancelled or replaced a sent transaction, so it never ran. */
export const REPLACED_MESSAGE = "The transaction was cancelled or replaced in your wallet, so it was not completed.";

/** True when a broadcast transaction was mined and reverted (see waitForSuccessfulReceipt). */
export function isRevertError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /failed on X Layer \(transaction reverted\)/i.test(raw);
}

/**
 * Waits for a wallet prompt or a broadcast transaction to settle, without giving up.
 * Timing out here would unlock the button while the wallet can still confirm later,
 * and a retry could then launch or pay twice. If it is slow, onSlow updates the message instead.
 */
export function waitForWallet<T>(promise: Promise<T>, onSlow: () => void, ms = WALLET_TIMEOUT_MS): Promise<T> {
  const timer = setTimeout(onSlow, ms);
  return promise.finally(() => clearTimeout(timer));
}

/** Rejects with a plain timeout error if the promise does not settle in time. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label = "The network"): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + " timed out")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export const READ_TIMEOUT_MS = 20_000;
/** Wallet prompts wait for a person, so they get a long limit that still ends a stuck request. */
export const WALLET_TIMEOUT_MS = 180_000;
