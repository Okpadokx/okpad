import { usesOkpadName } from "./brandWarning.ts";

/**
 * Impersonation ("fake token") rule.
 *
 * A token launched on OKPad is treated as an impersonation of OKPad when any of these hold:
 * 1. Its name or ticker uses the OKPad name or a close lookalike of it (usesOkpadName in lib/brandWarning.ts).
 *    Words that only contain the same letters, such as Cookpad or OK Paddle, are not matched.
 * 2. Its X link points to the official @okpadfamily account.
 * 3. Its website link points to okpad.family (or a subdomain of it), except the token's own page there.
 *
 * Impersonation tokens are hidden from public lists, search, the trade picker and trade tapes.
 * Their token page shows an "unofficial token" notice instead of the trading view. Unlike the
 * internal verification tokens in HIDDEN_EXPLORE_TOKENS, their volume, fees, revenue and launch
 * count stay in every aggregate (homepage totals, /api/metrics, analytics, metrics snapshot).
 */

export type ImpersonationCandidate = {
  address: string;
  name?: string | null;
  symbol?: string | null;
  metadataURI?: string | null;
};

/** Recorded impersonation tokens, kept as a backstop in case metadata cannot be read. */
export const KNOWN_IMPERSONATION_TOKENS: ReadonlySet<string> = new Set([
  "0xa8bf4f24a2462eea648c24f2dd6c371585bb0000", // "OkPad" (OKP), launched 2026-12-29 23:43:17 UTC
]);

/** The official OKPad token, once it exists: from the settings, and from the fee router's mainToken on chain. */
let configuredToken = "";
let chainToken = "";

function realAddress(address: string | null | undefined): string {
  const value = (address ?? "").trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(value) && !/^0x0{40}$/.test(value) ? value : "";
}

/** Called once by lib/config.ts with the configured main token. The official token is never an impersonation. */
export function setOfficialToken(address: string | null | undefined): void {
  configuredToken = realAddress(address);
}

/**
 * Called whenever fee router data arrives. Only the OKPad owner can set mainToken on that contract, so the
 * official token is recognised even before the site's settings are updated. A failed read (zero) changes nothing.
 */
export function noteOfficialToken(address: string | null | undefined): void {
  chainToken = realAddress(address) || chainToken;
}

/** True once either source named the official token. */
export function officialTokenKnown(): boolean {
  return configuredToken !== "" || chainToken !== "";
}

export function isOfficialToken(address: string | null | undefined): boolean {
  const value = realAddress(address);
  return value !== "" && (value === configuredToken || value === chainToken);
}

const OFFICIAL_X_HANDLE = "okpadfamily";
const OFFICIAL_DOMAIN = "okpad.family";
const TARGET = "okpad";

const LOOKALIKES: Record<string, string> = {
  "\u0430": "a", "\u03b1": "a", "\u0251": "a", "@": "a", "4": "a",
  "\u043e": "o", "\u03bf": "o", "\u0585": "o", "0": "o",
  "\u03ba": "k", "\u043a": "k",
  "\u0440": "p", "\u03c1": "p",
  "\u0501": "d", "\u0257": "d",
};

/** Normalises a token name or ticker for lookalike comparison. */
export function normalizeBrandText(raw: string | null | undefined): string {
  if (typeof raw !== "string" || !raw) return "";
  const folded = raw.normalize("NFKC").toLowerCase().replace(/[\u200b-\u200f\u2060\ufeff]/g, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let out = "";
  for (const ch of folded) {
    const mapped = LOOKALIKES[ch] ?? ch;
    if (/[a-z0-9]/.test(mapped)) out += mapped;
  }
  return out;
}

/** Adjacent-letter swaps and doubled letters of "okpad": kopad, opkad, okapd, okpda, ookpad, okkpad, okppad, okpaad, okpadd. */
const TYPO_VARIANTS: ReadonlySet<string> = (() => {
  const out = new Set<string>();
  for (let i = 0; i < TARGET.length - 1; i++) {
    if (TARGET[i] !== TARGET[i + 1]) out.add(TARGET.slice(0, i) + TARGET[i + 1] + TARGET[i] + TARGET.slice(i + 2));
  }
  for (let i = 0; i < TARGET.length; i++) out.add(TARGET.slice(0, i + 1) + TARGET[i] + TARGET.slice(i + 1));
  return out;
})();

/** True when a token name or ticker is "OKPad" or a close lookalike. */
export function isOkpadLookalike(raw: string | null | undefined): boolean {
  return usesOkpadName(raw) || TYPO_VARIANTS.has(normalizeBrandText(raw));
}

function parseLinks(metadataURI: string | null | undefined): { twitter: string; website: string } {
  if (typeof metadataURI !== "string" || !metadataURI) return { twitter: "", website: "" };
  try {
    const parsed = JSON.parse(metadataURI) as Record<string, unknown>;
    const pick = (...keys: string[]) => {
      for (const key of keys) if (typeof parsed?.[key] === "string") return parsed[key] as string;
      return "";
    };
    return {
      twitter: pick("twitter", "x", "twitterUrl", "xUrl"),
      website: pick("website", "web", "site", "url"),
    };
  } catch {
    return { twitter: "", website: "" };
  }
}

function hostAndPath(link: string): { host: string; path: string } | null {
  const value = link.trim().toLowerCase();
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : "https://" + value.replace(/^\/+/, "");
  try {
    const url = new URL(withScheme);
    return { host: url.hostname.replace(/\.$/, ""), path: url.pathname };
  } catch {
    return null;
  }
}

/** True when an X link points to the official @okpadfamily account (profile, post or community path on x.com/twitter.com, or a bare @handle). */
export function linksOfficialXAccount(link: string | null | undefined): boolean {
  if (typeof link !== "string") return false;
  const value = link.trim().toLowerCase();
  if (!value) return false;
  if (/^@?[a-z0-9_]+$/.test(value)) return value.replace(/^@/, "") === OFFICIAL_X_HANDLE;
  const parsed = hostAndPath(value);
  if (!parsed) return false;
  const host = parsed.host.replace(/^(www\.|mobile\.|m\.)/, "");
  if (!["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com", "fixupx.com", "nitter.net"].includes(host)) return false;
  const first = (parsed.path.split("/").filter(Boolean)[0] ?? "").replace(/^(?:@|%40)/, "");
  return first === OFFICIAL_X_HANDLE;
}

/** True when a website link points to okpad.family or one of its subdomains. */
export function linksOfficialWebsite(link: string | null | undefined): boolean {
  if (typeof link !== "string") return false;
  const parsed = hostAndPath(link);
  if (!parsed) return false;
  return parsed.host === OFFICIAL_DOMAIN || parsed.host.endsWith("." + OFFICIAL_DOMAIN);
}

/** True when a token impersonates OKPad under the rule documented in docs/incidents/. */
export function isImpersonationToken(token: ImpersonationCandidate | null | undefined): boolean {
  if (!token || typeof token.address !== "string") return false;
  const address = token.address.trim().toLowerCase();
  if (KNOWN_IMPERSONATION_TOKENS.has(address)) return true;
  if (isOfficialToken(address)) return false;
  if (isOkpadLookalike(token.name) || isOkpadLookalike(token.symbol)) return true;
  const links = parseLinks(token.metadataURI);
  return linksOfficialXAccount(links.twitter) || (linksOfficialWebsite(links.website) && !isOwnTokenPage(links.website, address));
}

/** Creators may link to their own token's page on okpad.family. */
function isOwnTokenPage(link: string, address: string): boolean {
  return hostAndPath(link)?.path.replace(/\/+$/, "") === "/token/" + address;
}
