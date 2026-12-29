export type TokenMeta = {
  description: string;
  image: string;
  twitter: string;
  telegram: string;
  website: string;
};

const BLOCKED_SCHEME = /^(javascript|data|vbscript|file|blob):/i;
const UNSAFE = /<|>|onerror\s*=|onload\s*=|script/i;

/**
 * Name and ticker sanitizing. The launch contracts accept any non-empty name up to 32 bytes
 * and ticker up to 12 bytes, including the word "script", so only angle brackets are blocked
 * here. Length is counted in UTF-8 bytes, the same way the contract counts it.
 */
export function sanitizeLaunchText(raw: string, maxBytes: number): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (/<|>/.test(cleaned)) throw new Error("Text contains blocked markup.");
  if (new TextEncoder().encode(cleaned).length > maxBytes) throw new Error("Text exceeds " + maxBytes + " characters.");
  return cleaned;
}

export function sanitizeText(raw: string, max: number): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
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
    twitter: sanitizeUrl(meta.twitter),
    telegram: sanitizeUrl(meta.telegram),
    website: sanitizeUrl(meta.website),
  });
}

export function parseMetadata(raw?: string | null): TokenMeta {
  const empty: TokenMeta = { description: "", image: "", twitter: "", telegram: "", website: "" };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<TokenMeta>;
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

function safeParsed(value?: string): string {
  try {
    return sanitizeText(value || "", 500);
  } catch {
    return "";
  }
}

function safeUrl(value?: string): string {
  try {
    return sanitizeUrl(value || "");
  } catch {
    return "";
  }
}
