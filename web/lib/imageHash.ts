/**
 * SSRF-safe server-side image content hasher (plan item 21).
 *
 * Fetches a token artwork URL over HTTPS (or IPFS/Arweave via public gateway),
 * blocks private/loopback/link-local/metadata IPs (including after DNS resolution
 * and redirects), enforces a strict size and timeout cap, checks image headers/magic
 * bytes, and returns a SHA-256 content hash so re-uploaded copies of the same image
 * are caught even when hosted at a different URL.
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const TIMEOUT_MS = 4_000;
const MAX_REDIRECTS = 2;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const CACHE_MAX = 500;

const cache = new Map<string, { hash: string | null; expiresAt: number }>();

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

/** True when an IPv4 or IPv6 address is loopback, private, link-local, metadata, or reserved. */
export function isBlockedIp(raw: string): boolean {
  const ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const kind = isIP(ip);
  if (kind === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const b0 = (n >>> 24) & 0xff;
    const b1 = (n >>> 16) & 0xff;
    if (b0 === 0) return true; // 0.0.0.0/8
    if (b0 === 10) return true; // 10.0.0.0/8
    if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 CGNAT
    if (b0 === 127) return true; // 127.0.0.0/8 loopback
    if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12
    if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16
    if (b0 >= 224) return true; // multicast & reserved
    return false;
  }
  if (kind === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // fc00::/7 ULA
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true; // fe80::/10
    if (ip.startsWith("ff")) return true; // multicast
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedIp(mapped[1]!);
    // Hex-encoded IPv4-mapped IPv6 (e.g. ::ffff:7f00:1)
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1]!, 16);
      const lo = parseInt(mappedHex[2]!, 16);
      return isBlockedIp(`${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`);
    }
    return false;
  }
  return true;
}

export function isBlockedHostname(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata.google.internal" || h === "metadata") return true;
  if (isIP(h.replace(/^\[|\]$/g, "")) !== 0) return isBlockedIp(h);
  return false;
}

/** Converts an artwork reference to a safe HTTPS URL, or null when disallowed. */
export function normalizeFetchableImageUrl(raw: string | null | undefined): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let candidate = trimmed;
  const ipfsMatch = trimmed.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i);
  if (ipfsMatch) candidate = "https://ipfs.io/ipfs/" + ipfsMatch[1]!.replace(/^\/+/, "");
  const arMatch = trimmed.match(/^ar:\/\/(.+)$/i);
  if (arMatch) candidate = "https://arweave.net/" + arMatch[1]!.replace(/^\/+/, "");
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    if (isBlockedHostname(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function looksLikeImage(contentType: string | null, bytes: Uint8Array): boolean {
  const ct = (contentType ?? "").toLowerCase().split(";")[0]!.trim();
  if (ct.startsWith("image/")) return true;
  if (bytes.length < 4) return false;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // GIF
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return true;
  // WebP (RIFF....WEBP)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return true;
  }
  return false;
}

export interface ImageHashDeps {
  lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  skipCache?: boolean;
}

function cacheSet(key: string, hash: string | null) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, { hash, expiresAt: Date.now() + CACHE_TTL_MS });
}

/** The stored hash without any download: null when the image could not be hashed, undefined when not tried yet. */
export function cachedImageContentHash(rawUrl: string | null | undefined): string | null | undefined {
  const url = normalizeFetchableImageUrl(rawUrl);
  if (!url) return null;
  const hit = cache.get(url.toString());
  return hit && hit.expiresAt > Date.now() ? hit.hash : undefined;
}

/**
 * Downloads an image safely (SSRF-guarded, size-capped, timeout-capped) and returns
 * `sha256:<hex>`, or null if the URL is invalid, blocked, unreachable, or not an image.
 */
export async function fetchImageContentHash(rawUrl: string | null | undefined, deps: ImageHashDeps = {}): Promise<string | null> {
  const initial = normalizeFetchableImageUrl(rawUrl);
  if (!initial) return null;
  const cacheKey = initial.toString();
  if (!deps.skipCache) {
    const hit = cache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.hash;
  }

  const lookupFn = deps.lookupFn ?? ((host) => lookup(host, { all: true }));
  const fetchFn = deps.fetchFn ?? ((u, init) => fetch(u, init));

  let current: URL = initial;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (isBlockedHostname(current.hostname)) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }
      const records = await lookupFn(current.hostname).catch(() => []);
      if (records.length === 0 || records.some((r) => isBlockedIp(r.address))) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const res = await fetchFn(current.toString(), {
        method: "GET",
        redirect: "manual",
        signal: ctrl.signal,
        headers: { Accept: "image/*,*/*;q=0.1" },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === MAX_REDIRECTS) {
          if (!deps.skipCache) cacheSet(cacheKey, null);
          return null;
        }
        const nextUrl = normalizeFetchableImageUrl(new URL(loc, current).toString());
        if (!nextUrl) {
          if (!deps.skipCache) cacheSet(cacheKey, null);
          return null;
        }
        current = nextUrl;
        continue;
      }

      if (!res.ok) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const contentLen = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLen) && contentLen > MAX_BYTES) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => {});
            if (!deps.skipCache) cacheSet(cacheKey, null);
            return null;
          }
          chunks.push(value);
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > MAX_BYTES) {
          if (!deps.skipCache) cacheSet(cacheKey, null);
          return null;
        }
        chunks.push(buf);
        total = buf.byteLength;
      }

      if (total === 0) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }

      if (!looksLikeImage(res.headers.get("content-type"), combined)) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const hash = "sha256:" + createHash("sha256").update(combined).digest("hex");
      if (!deps.skipCache) cacheSet(cacheKey, hash);
      return hash;
    }
    return null;
  } catch {
    if (!deps.skipCache) cacheSet(cacheKey, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
