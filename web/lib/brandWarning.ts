/**
 * Finds tokens that use the OKPad name or link to OKPad's own pages without being an official token.
 * Anyone can launch a token with any name, so this only adds a factual label. Nothing is blocked.
 */
import { normalizeLabel } from "./copycat.ts";
import { stripHiddenChars } from "./tokenText.ts";

export type BrandReason = "name" | "ticker" | "website" | "x" | "telegram";

export type BrandWarning = {
  /** Short label for badges and headings. */
  label: "Not an official OKPad token";
  /** One sentence that says what was found. */
  detail: string;
  reasons: BrandReason[];
};

export type BrandCandidate = {
  address?: string | null;
  name?: string | null;
  symbol?: string | null;
  /** The token's stored metadata JSON. The image field is ignored: uploaded images are hosted on okpad.family. */
  metadataURI?: string | null;
};

const BRAND = "okpad";
const BRAND_DOMAIN = "okpad.family";
const BRAND_X_HANDLE = "okpadfamily";
const ZERO = /^0x0{40}$/i;

// Letters that look like O, K, P, A or D and that Unicode normalization leaves alone.
const LOOKALIKES: Record<string, string> = {
  "\u1d0f": "o", "\u1d0b": "k", "\u1d18": "p", "\u1d00": "a", "\u1d05": "d",
  "\u0251": "a", "\u0252": "a", "\u0585": "o", "\u0555": "o", "\u0275": "o", "\u2c9f": "o", "\u2c9e": "o", "\u03c3": "o", "\u0398": "o", "\u03b8": "o",
  "\u0138": "k", "\u0199": "k", "\u049b": "k", "\u049d": "k", "\u049f": "k", "\u04a1": "k", "\u13e6": "k", "\uab96": "k", "\u2c95": "k", "\u2c94": "k",
  "\u01a5": "p", "\u00fe": "p", "\u13e2": "p", "\uab92": "p", "\u146d": "p", "\u2ca3": "p", "\u2ca2": "p",
  "\u15e9": "a", "\u13aa": "a", "\uab7a": "a", "\u2c81": "a", "\u2c80": "a", "\u039b": "a", "\u03bb": "a", "\u0394": "a",
  "\u0257": "d", "\u0256": "d", "\u15ea": "d", "\u13a0": "d", "\uab70": "d", "\u0501": "d",
};

/** Emoji letters: regional indicators and filled squares or circles. */
function emojiLetter(code: number): string | null {
  for (const start of [0x1f1e6, 0x1f150, 0x1f170]) {
    if (code >= start && code < start + 26) return String.fromCharCode(97 + code - start);
  }
  return null;
}

/** Folds styled and lookalike letters to plain ones, keeping spaces, punctuation and capitals. */
function foldKeepingWords(raw: string): string {
  let out = "";
  for (const ch of stripHiddenChars(raw).normalize("NFKD").replace(/[\p{M}\ufe0e\ufe0f]/gu, "")) {
    out += LOOKALIKES[ch] ?? emojiLetter(ch.codePointAt(0)!) ?? ch;
  }
  return out;
}

const LEADING = "(?:the|real|official|my|new|get|go|buy|join|not|baby|mini|x|okx|xlayer)*";
// Ordinary words that only start with the same letters: OK paddle, OK paddy, OK padre, OK padlock, OK padding.
const OTHER_WORD = /^(?:dl|dy|di|de|do|re$|res$|lock|awan|ma$)/;
const SINGLE_WORD = new RegExp("^" + LEADING + "o+k+p+a+d(.*)$");
const SWAPPED = new Set(["kopad", "opkad", "okapd", "okpda"]);

function wordUsesBrand(word: string): boolean {
  if (SWAPPED.has(word)) return true;
  const match = SINGLE_WORD.exec(word);
  if (!match) return false;
  return /^d*$/.test(match[1]!) || !OTHER_WORD.test(match[1]!);
}

/** True when text contains the OKPad name, a lookalike spelling, or the name with characters between its letters. */
export function usesOkpadName(raw: string | null | undefined): boolean {
  if (typeof raw !== "string" || !raw) return false;
  const folded = foldKeepingWords(raw.slice(0, 256));
  // "$" and "@" stand for letters inside a word, but at the start they only mark a ticker or a handle.
  const chunks = folded.split(/[^\p{L}\p{N}$@]+/u).map((c) => c.replace(/^[$@]+/, "")).filter(Boolean);
  if (chunks.some((chunk) => wordUsesBrand(normalizeLabel(chunk)))) return true;
  // "OK Pad", "O.K.Pad" and "OKPadMoon": whole neighbouring words that spell the name exactly.
  const words = chunks
    .flatMap((chunk) => chunk.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u))
    .map(normalizeLabel)
    .filter(Boolean);
  for (let start = 0; start < words.length; start += 1) {
    let joined = "";
    for (let end = start; end < words.length && joined.length < BRAND.length; end += 1) {
      joined += words[end];
      if (joined === BRAND) return true;
    }
  }
  return false;
}

function asUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const value = raw.trim();
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : "https://" + value);
  } catch {
    return null;
  }
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, "").replace(/^(?:www|mobile|m)\./, "");
}

/** The part of a link people read: every host label, and the account name on X and Telegram. */
function linkUsesBrand(raw: unknown): boolean {
  const url = asUrl(raw);
  if (!url) return false;
  const host = hostOf(url);
  if (host === BRAND_DOMAIN || host.endsWith("." + BRAND_DOMAIN)) return true;
  if (host === "x.com" || host === "twitter.com" || host === "t.me" || host === "telegram.me") {
    const account = (url.pathname.split("/").filter(Boolean)[0] ?? "").replace(/^@/, "");
    return account.toLowerCase() === BRAND_X_HANDLE || usesOkpadName(account);
  }
  // The written host keeps lookalike letters that URL parsing turns into xn-- codes.
  const written = String(raw).trim().replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0]!;
  return [...host.split("."), ...written.split(".")].some((label) => usesOkpadName(label));
}

const REASON_TEXT: Record<BrandReason, string> = {
  name: "uses the OKPad name",
  ticker: "uses the OKPad name as its ticker",
  website: "links to a website with the OKPad name",
  x: "links to an X account with the OKPad name",
  telegram: "links to a Telegram account with the OKPad name",
};

/**
 * Null when there is nothing to warn about. `officialAddresses` lists the real OKPad token, if there is
 * one: pass the fee router's `mainToken`. Empty and zero addresses are ignored.
 */
export function okpadBrandWarning(
  token: BrandCandidate,
  officialAddresses: readonly (string | null | undefined)[] = [],
): BrandWarning | null {
  const own = token.address?.toLowerCase();
  if (own && officialAddresses.some((a) => a && !ZERO.test(a) && a.toLowerCase() === own)) return null;
  let links: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(token.metadataURI || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) links = parsed as Record<string, unknown>;
  } catch {
    // Metadata that is not JSON has no links to check.
  }
  const reasons: BrandReason[] = [];
  if (usesOkpadName(token.name)) reasons.push("name");
  if (usesOkpadName(token.symbol)) reasons.push("ticker");
  if (linkUsesBrand(links.website)) reasons.push("website");
  if (linkUsesBrand(links.twitter)) reasons.push("x");
  if (linkUsesBrand(links.telegram)) reasons.push("telegram");
  if (reasons.length === 0) return null;
  const parts = reasons.map((r) => REASON_TEXT[r]);
  const list = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
  return {
    label: "Not an official OKPad token",
    detail: "This token " + list + ", but it is not an official OKPad token.",
    reasons,
  };
}
