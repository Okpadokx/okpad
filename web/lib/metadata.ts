import { stripHiddenChars } from "./tokenText.ts";

export type TokenMeta = {
  description: string;
  image: string;
  twitter: string;
  telegram: string;
  website: string;
};

const BLOCKED_SCHEME = /^(javascript|data|vbscript|file|blob):/i;
// "script" alone is an ordinary word (prescription, manuscript); only markup and script URLs are blocked.
const UNSAFE = /<|>|onerror\s*=|onload\s*=|(?:java|vb)script:/i;

/**
 * Name and ticker sanitizing. The launch contracts accept any non-empty name up to 32 bytes
 * and ticker up to 12 bytes, including the word "script", so only angle brackets are blocked
 * here. Length is counted in UTF-8 bytes, the same way the contract counts it.
 */
export function sanitizeLaunchText(raw: string, maxBytes: number): string {
  const cleaned = stripHiddenChars(raw).replace(/\s+/gu, " ").trim();
  if (/<|>/.test(cleaned)) throw new Error("Text contains blocked markup.");
  if (new TextEncoder().encode(cleaned).length > maxBytes) throw new Error("Text exceeds " + maxBytes + " characters.");
  return cleaned;
}

export function sanitizeText(raw: string, max: number): string {
  const cleaned = stripHiddenChars(raw.replace(/[\u0000-\u001f\u007f]/g, "")).trim();
  if (UNSAFE.test(cleaned)) throw new Error("Text contains blocked markup.");
  if (cleaned.length > max) throw new Error(`Text exceeds ${max} characters.`);
  return cleaned;
}

export function sanitizeUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (BLOCKED_SCHEME.test(value) || UNSAFE.test(value)) {
    throw new Error("Only https:// and ipfs:// URLs are allowed.");
  }
  if (!(value.startsWith("https://") || value.startsWith("ipfs://"))) {
    throw new Error("Only https:// and ipfs:// URLs are allowed.");
  }
  return value;
}

export function resolveImageUrl(raw?: string | null): string {
  if (!raw) return "";
  try {
    const clean = sanitizeUrl(raw);
    if (!clean) return "";
    // Uploaded images are stored as https://okpad.family/i/<id>. Load them from whichever
    // host serves the page (preview deployments, local runs) instead of only production.
    const uploaded = /^https:\/\/okpad\.family\/i\/([a-z0-9]{12})$/.exec(clean);
    if (uploaded) return "/i/" + uploaded[1];
    const localTokenImage = /^https:\/\/okpad\.family\/(token-images\/[a-f0-9]{64}\.(?:png|jpg|webp|gif))$/.exec(clean);
    if (localTokenImage) return "/" + localTokenImage[1];
    if (clean.startsWith("ipfs://")) {
      const path = clean.slice("ipfs://".length).replace(/^ipfs\//i, "");
      return path ? `https://ipfs.io/ipfs/${path}` : "";
    }
    return clean;
  } catch {
    return "";
  }
}

export function encodeMetadata(meta: TokenMeta): string {
  return JSON.stringify({
    description: sanitizeText(meta.description, 500),
    image: sanitizeUrl(meta.image),
    twitter: normalizeXLink(meta.twitter),
    telegram: normalizeTelegramLink(meta.telegram),
    website: normalizeWebsite(meta.website),
  });
}

export function parseMetadata(raw?: string | null): TokenMeta {
  const empty: TokenMeta = { description: "", image: "", twitter: "", telegram: "", website: "" };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<TokenMeta> | null;
    if (!parsed || typeof parsed !== "object") return empty;
    return {
      description: safeParsed(parsed.description),
      image: safeUrl(parsed.image),
      twitter: safeUrl(parsed.twitter),
      telegram: safeUrl(parsed.telegram),
      website: safeUrl(parsed.website),
    };
  } catch {
    return empty;
  }
}

function safeParsed(value?: unknown): string {
  try {
    if (typeof value !== "string") return "";
    return sanitizeText(value, 500);
  } catch {
    return "";
  }
}

function safeUrl(value?: unknown): string {
  try {
    if (typeof value !== "string") return "";
    const clean = sanitizeUrl(value);
    // Hidden characters and "https://okpad.family@other.site" both make a link look like another one.
    if (!clean || stripHiddenChars(clean) !== clean) return "";
    const url = new URL(clean);
    return url.username || url.password ? "" : clean;
  } catch {
    return "";
  }
}

/*
 * Social links. New launches store normalized https://x.com/... and https://t.me/... links,
 * and websites as https://<domain>. Existing tokens keep whatever was stored, so the display
 * helpers below only decide whether a stored link really points at X or Telegram.
 */

export class LinkError extends Error {}

/** Longest social link or handle the launch form accepts. */
export const MAX_SOCIAL_LINK = 200;

const X_HOSTS = new Set(["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"]);
const TELEGRAM_HOSTS = new Set(["t.me", "www.t.me", "telegram.me", "www.telegram.me"]);
const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const X_RESERVED = new Set([
  "home", "explore", "search", "notifications", "messages", "settings", "i", "intent", "share",
  "compose", "login", "logout", "signup", "tos", "privacy", "about", "hashtag", "jobs",
]);
const TELEGRAM_NAME = /^[A-Za-z0-9_]{4,32}$/;
const TELEGRAM_RESERVED = new Set(["share", "addstickers", "addemoji", "proxy", "socks", "iv", "login", "confirmphone"]);

function stripControls(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f\s]+/g, "");
}

/** Parses "x.com/a", "https://x.com/a", "http://x.com/a" into a URL. Returns null when it is not URL-like. */
function looseUrl(value: string): URL | null {
  let candidate = value;
  if (/^http:\/\//i.test(candidate)) candidate = "https://" + candidate.slice("http://".length);
  if (!/^https:\/\//i.test(candidate)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) return null;
    if (!/^[^/]+\.[^/]+/.test(candidate)) return null;
    candidate = "https://" + candidate;
  }
  try {
    const url = new URL(candidate);
    if (url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

function pathParts(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

/** Returns the canonical https://x.com/... form, or null when the value is not a real X link. */
export function tryNormalizeXLink(raw: string): string | null {
  const value = stripControls(raw);
  if (!value) return "";
  if (value.length > MAX_SOCIAL_LINK) return null;
  const handle = value.startsWith("@") ? value.slice(1) : value;
  if (X_HANDLE.test(handle) && !value.includes(".") && !value.includes("/")) {
    return "https://x.com/" + handle;
  }
  const url = looseUrl(value);
  if (!url || !X_HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = pathParts(url);
  if (parts.length === 0) return null;
  // Communities: x.com/i/communities/<id>
  if (parts[0].toLowerCase() === "i" && parts[1]?.toLowerCase() === "communities" && /^\d{1,25}$/.test(parts[2] ?? "") && parts.length === 3) {
    return "https://x.com/i/communities/" + parts[2];
  }
  const user = parts[0].replace(/^@/, "");
  if (!X_HANDLE.test(user) || X_RESERVED.has(user.toLowerCase())) return null;
  if (parts.length === 1) return "https://x.com/" + user;
  // Posts: x.com/<handle>/status/<id>, optionally followed by /photo/1, /video/1 or a list suffix.
  if (parts[1].toLowerCase() === "status" && /^\d{1,25}$/.test(parts[2] ?? "")) {
    const rest = parts.slice(3);
    if (rest.length === 0) return "https://x.com/" + user + "/status/" + parts[2];
    if (rest.length === 2 && /^(photo|video)$/i.test(rest[0]) && /^\d{1,2}$/.test(rest[1])) {
      return "https://x.com/" + user + "/status/" + parts[2];
    }
    return null;
  }
  return null;
}

export function normalizeXLink(raw: string): string {
  const result = tryNormalizeXLink(raw);
  if (result === null) {
    throw new LinkError("Enter an X link, like x.com/yourname, a post link, a community link, or @yourname.");
  }
  return result;
}

/** Returns the canonical https://t.me/... form, or null when the value is not a real Telegram link. */
export function tryNormalizeTelegramLink(raw: string): string | null {
  const value = stripControls(raw);
  if (!value) return "";
  if (value.length > MAX_SOCIAL_LINK) return null;
  const handle = value.startsWith("@") ? value.slice(1) : value;
  if (TELEGRAM_NAME.test(handle) && !value.includes(".") && !value.includes("/")) {
    return "https://t.me/" + handle;
  }
  const url = looseUrl(value);
  if (!url || url.hostname.toLowerCase() !== "t.me" && url.hostname.toLowerCase() !== "www.t.me") return null;
  const parts = pathParts(url);
  if (parts.length === 0) return null;
  // Invite links: t.me/+abc, t.me/joinchat/abc
  if (parts[0].startsWith("+") && /^[A-Za-z0-9_-]{5,64}$/.test(parts[0].slice(1)) && parts.length === 1) {
    return "https://t.me/" + parts[0];
  }
  if (parts[0].toLowerCase() === "joinchat" && /^[A-Za-z0-9_-]{5,64}$/.test(parts[1] ?? "") && parts.length === 2) {
    return "https://t.me/joinchat/" + parts[1];
  }
  // Public channels and groups, optionally a post: t.me/<name> or t.me/<name>/<post>, t.me/s/<name>
  let index = 0;
  if (parts[0].toLowerCase() === "s" && parts.length >= 2) index = 1;
  const name = parts[index].replace(/^@/, "");
  if (!TELEGRAM_NAME.test(name) || TELEGRAM_RESERVED.has(name.toLowerCase())) return null;
  const rest = parts.slice(index + 1);
  if (rest.length === 0) return "https://t.me/" + name;
  if (rest.length === 1 && /^\d{1,12}$/.test(rest[0])) return "https://t.me/" + name + "/" + rest[0];
  return null;
}

export function normalizeTelegramLink(raw: string): string {
  const result = tryNormalizeTelegramLink(raw);
  if (result === null) {
    throw new LinkError("Enter a Telegram link, like t.me/yourname, or @yourname.");
  }
  return result;
}

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/** Accepts a bare domain like example.com and stores it as https://example.com. Only https is kept. */
export function tryNormalizeWebsite(raw: string): string | null {
  const value = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!value) return "";
  if (value.length > MAX_SOCIAL_LINK || /\s/.test(value) || UNSAFE.test(value)) return null;
  const url = looseUrl(value);
  if (!url || url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label))) return null;
  if (!/^[a-z]{2,63}$|^xn--[a-z0-9-]{2,59}$/i.test(labels[labels.length - 1])) return null;
  const tail = url.pathname === "/" && !url.search && !url.hash ? "" : url.pathname + url.search + url.hash;
  return "https://" + host + (tail === "/" ? "" : tail);
}

export function normalizeWebsite(raw: string): string {
  const result = tryNormalizeWebsite(raw);
  if (result === null) {
    throw new LinkError("Enter a website, like example.com.");
  }
  return result;
}

function storedHost(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when a stored token link really points at X (x.com or twitter.com). */
export function isXLink(value?: string | null): boolean {
  if (!value) return false;
  const host = storedHost(value.trim());
  return host !== null && X_HOSTS.has(host);
}

/** True when a stored token link really points at Telegram. telegram.me is Telegram's own older domain. */
export function isTelegramLink(value?: string | null): boolean {
  if (!value) return false;
  const host = storedHost(value.trim());
  return host !== null && TELEGRAM_HOSTS.has(host);
}

/** Link for a saved handle or link. Empty when there is none. */
export function socialUrl(value: string, host: "x" | "telegram"): string {
  if (!value) return "";
  if (value.startsWith("https://")) return value;
  if (!/^[A-Za-z0-9_]+$/.test(value)) return "";
  return (host === "x" ? "https://x.com/" : "https://t.me/") + value;
}
