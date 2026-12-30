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
  "\u0257": "d", "\u0256": "d", "\u15ea": "d", "\u13a0": "d", "\uab70": "d", "\u0501": "d", "\u00f0": "d", "\u00d0": "d",
  "\ua4f3": "o", "\ua4d7": "k", "\ua4d1": "p", "\ua4ee": "a", "\ua4d3": "d", // Lisu
  "\u3007": "o", "\u0d20": "o", "\u101d": "o", "\u05e1": "o", "\ua74a": "o", "\ua74b": "o", "\u0186": "o", "\u0254": "o",
  "\ua740": "k", "\ua741": "k", "\u2c69": "k", "\u2c6a": "k", "\u2c63": "p", "\u1d7d": "p", "\u023a": "a", "\u2c65": "a", "\u2200": "a",
};

/** Circles in front of "KPad" that read as its O, and the "OK" button emoji. */
const ROUND_O = /[\u2b55\u26aa\u26ab\u25cb\u25ef\u25cf\u{1f534}\u{1f535}\u{1f7e0}-\u{1f7e4}\u{1f311}-\u{1f315}\u{1fa99}](?=\ufe0f?\p{L})/gu;
const OK_BUTTON = /\u{1f197}/gu;
/** Any script's digit zero reads as O. */
const ZERO_DIGITS = /[\u0660\u06f0\u07c0\u0966\u09e6\u0a66\u0ae6\u0b66\u0be6\u0c66\u0ce6\u0d66\u0e50\u0ed0\u0f20\u1040\u17e0\u1810]/gu;
const DIRECTION_OVERRIDE = /[\u202d\u202e\u2066-\u2068]/u;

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
  const prepared = raw.replace(ROUND_O, "o").replace(OK_BUTTON, "OK").replace(ZERO_DIGITS, "0");
  for (const ch of stripHiddenChars(prepared).normalize("NFKD").replace(/[\p{M}\ufe0e\ufe0f]/gu, "")) {
    out += LOOKALIKES[ch] ?? emojiLetter(ch.codePointAt(0)!) ?? ch;
  }
  return out;
}

/** Letters before "okpad" that make another word: tokpad, wokpad, bangkokpad. Cookpad and bookpad have a double o. */
const OTHER_START = /^(?:t|w|y|b|r|n|br|st|sm|bl|gr|tikt|bangk|reeb|springb|kap|am|vladivost|bialyst)$/;
// Ordinary words that only start with the same letters: OK paddle, paddy, padre, padlock, padding, padel, pad thai.
// Kept narrow, because "OKPadDex" and "OKPadDividend" use the name.
const OTHER_WORD = /^(?:dl|dy|di(?:ng|es?$)|de[nr]s?$|dock|res?$|els?$|lock|awan|ma$|thai)/;
const SINGLE_WORD = /^(.*?)(o+)k+p+a+d(.*)$/;
/** Swapped letters, other letters that look the same (Q for O, "cl" for d), and the name written backwards. */
const SWAPPED = new Set(["dapko", "kopad", "opkad", "okapd", "okpda", "qkpad", "okpacl", "okpaci"]);

function wordUsesBrand(word: string): boolean {
  if (SWAPPED.has(word)) return true;
  const match = SINGLE_WORD.exec(word);
  if (!match) return false;
  const [, before, os, after] = match as unknown as [string, string, string, string];
  if (before && (os.length > 1 || OTHER_START.test(before))) return false;
  return /^d*$/.test(after) || !OTHER_WORD.test(after);
}

/** True when text contains the OKPad name, a lookalike spelling, or the name with characters between its letters. */
export function usesOkpadName(raw: string | null | undefined): boolean {
  if (typeof raw !== "string" || !raw) return false;
  const text = raw.slice(0, 256);
  // "dapKO" with a direction override is shown as "OKpad".
  if (DIRECTION_OVERRIDE.test(text) && foldedUsesBrand(foldKeepingWords(Array.from(text).reverse().join("")))) return true;
  return foldedUsesBrand(foldKeepingWords(text));
}

function foldedUsesBrand(folded: string): boolean {
  // "$" and "@" stand for letters inside a word, but at the start they only mark a ticker or a handle.
  const chunks = folded.split(/[^\p{L}\p{N}$@]+/u).map((c) => c.replace(/^[$@]+/, "")).filter(Boolean);
  if (chunks.some((chunk) => wordUsesBrand(normalizeLabel(chunk)))) return true;
  // "OK Pad", "O.K.Pad", "OK Pad2" and "OKPadMoon": neighbouring words that spell the name from the first letter on.
  const words = chunks
    .flatMap((chunk) => chunk.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u))
    .map(normalizeLabel)
    .filter(Boolean);
  for (let start = 0; start < words.length; start += 1) {
    let joined = "";
    for (let end = start; end < words.length && joined.length < BRAND.length; end += 1) {
      joined += words[end];
      if (joined === BRAND) {
        if (!OTHER_WORD.test(words[end + 1] ?? "") || end === start) return true;
      } else if (joined.length > BRAND.length && joined.startsWith(BRAND) && /^o?k?pad/.test(words[end]!) && wordUsesBrand(joined)) return true;
      // The last word must hold all of "pad": "OK Pa Dude" only happens to spell it.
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

const SOCIAL_HOSTS = new Set(["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com", "fixupx.com", "nitter.net", "t.me", "telegram.me", "telegram.dog"]);

function decodeLoose(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The part of a link people read: every host label, and the account name on X and Telegram. */
function linkUsesBrand(raw: unknown): boolean {
  const url = asUrl(raw);
  if (!url) return false;
  const host = hostOf(url);
  if (host === BRAND_DOMAIN || host.endsWith("." + BRAND_DOMAIN)) return true;
  // Redirects and tricks such as okpad.family@evil.example still show our address to the reader.
  if (/okpad\.family|okpadfamily/i.test(decodeLoose(url.href.slice(url.origin.length)) + url.username + url.password)) return true;
  // An encoded lookalike keeps its plain letters in front: xn--kpad-... is "okpad" with another letter for the O.
  if (host.split(".").some((label) => /^xn--(?:kpad|opad|okad|okpd|okpa)-/.test(label))) return true;
  if (SOCIAL_HOSTS.has(host)) {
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
