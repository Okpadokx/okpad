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
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { expandIpv6 } from "./rpcGuard.ts";

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const TIMEOUT_MS = 4_000;
const MAX_REDIRECTS = 2;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FAILED_TTL_MS = 10 * 60 * 1000; // a host that was down gets another try
const CACHE_MAX = 500;

const cache = new Map<string, { hash: string | null; expiresAt: number }>();

const blockedV4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blockedV4.addSubnet(net, bits, "ipv4");

/** True unless the address is an ordinary public internet address. */
export function isBlockedIp(raw: string): boolean {
  const ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const kind = isIP(ip);
  if (kind === 4) return blockedV4.check(ip, "ipv4");
  if (kind !== 6) return true;
  const g = expandIpv6(ip);
  if (!g) return true;
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return isBlockedIp([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join("."));
  }
  // Only 2000::/3 is public. Inside it, skip ranges that wrap an IPv4 address or are reserved.
  if (g[0]! >> 13 !== 1) return true;
  if (g[0] === 0x2001 && (g[1]! < 0x200 || g[1] === 0xdb8)) return true; // Teredo and other special use, documentation
  return g[0] === 0x2002 || (g[0] === 0x3fff && g[1]! < 0x1000); // 6to4, documentation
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

/** Decides from the bytes alone. The content type is set by the other server, and SVG is not a picture here. */
function looksLikeImage(bytes: Uint8Array): boolean {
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
  // AVIF and HEIC (....ftyp)
  return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/**
 * GET over HTTPS to the exact address that was just checked. A normal fetch looks the name up again,
 * so a hostile DNS server could answer with a private address the second time.
 */
export function pinnedGet(url: string, init: { signal: AbortSignal }, address: string): Promise<Response> {
  return new Promise((resolve, reject) => {
    const family = isIP(address);
    const req = httpsRequest(
      url,
      {
        method: "GET",
        agent: false,
        signal: init.signal,
        headers: { Accept: "image/*,*/*;q=0.1", "Accept-Encoding": "identity", "User-Agent": "okpad-web/1.0" },
        lookup: (_host, options, callback) => {
          if (options.all) (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address, family }]);
          else callback(null, address, family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 502;
        const headers = new Headers();
        for (const name of ["location", "content-length", "content-type"]) {
          const value = res.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        if (status !== 200) {
          res.destroy();
          resolve(new Response(null, { status: status >= 200 && status <= 599 ? status : 502, headers }));
          return;
        }
        resolve(new Response(Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>, { status, headers }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export interface ImageHashDeps {
  lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
  /** The last argument is the checked address that the request must connect to. */
  fetchFn?: (url: string, init: { signal: AbortSignal }, address: string) => Promise<Response>;
  skipCache?: boolean;
}

function cacheSet(key: string, hash: string | null) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, { hash, expiresAt: Date.now() + (hash ? CACHE_TTL_MS : FAILED_TTL_MS) });
}

/** Keeps a hash that was read from the shared cache, so this instance does not ask again. */
export function rememberImageHash(rawUrl: string, hash: string): void {
  const url = normalizeFetchableImageUrl(rawUrl);
  if (url) cacheSet(url.toString(), hash);
}

/** The stored hash without any download: null when the image could not be hashed, undefined when not tried yet. */
export function cachedImageContentHash(rawUrl: string | null | undefined): string | null | undefined {
  const url = normalizeFetchableImageUrl(rawUrl);
  if (!url) return null;
  const hit = cache.get(url.toString());
  return hit && hit.expiresAt > Date.now() ? hit.hash : undefined;
}

const inflight = new Map<string, Promise<string | null>>();

/** Same as downloadImageContentHash, but requests for the same image at the same time share one download. */
export function fetchImageContentHash(rawUrl: string | null | undefined, deps: ImageHashDeps = {}): Promise<string | null> {
  const key = deps.skipCache ? undefined : normalizeFetchableImageUrl(rawUrl)?.toString();
  if (!key) return downloadImageContentHash(rawUrl, deps);
  let pending = inflight.get(key);
  if (!pending) {
    pending = downloadImageContentHash(rawUrl, deps).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}

/**
 * Downloads an image safely (SSRF-guarded, size-capped, timeout-capped) and returns
 * `sha256:<hex>`, or null if the URL is invalid, blocked, unreachable, or not an image.
 */
async function downloadImageContentHash(rawUrl: string | null | undefined, deps: ImageHashDeps = {}): Promise<string | null> {
  const initial = normalizeFetchableImageUrl(rawUrl);
  if (!initial) return null;
  const cacheKey = initial.toString();
  if (!deps.skipCache) {
    const hit = cache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.hash;
  }

  const lookupFn = deps.lookupFn ?? ((host) => lookup(host, { all: true }));
  const fetchFn = deps.fetchFn ?? pinnedGet;

  let current: URL = initial;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  // The name lookup cannot be cancelled, so it races the same time limit as the download.
  const expired = new Promise<never>((_, reject) => ctrl.signal.addEventListener("abort", () => reject(new Error("Timed out")), { once: true }));
  expired.catch(() => undefined);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (isBlockedHostname(current.hostname)) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }
      const records = await Promise.race([lookupFn(current.hostname).catch(() => []), expired]);
      if (records.length === 0 || records.some((r) => isBlockedIp(r.address))) {
        if (!deps.skipCache) cacheSet(cacheKey, null);
        return null;
      }

      const address = (records.find((r) => isIP(r.address) === 4) ?? records[0]!).address;
      const res = await Promise.race([fetchFn(current.toString(), { signal: ctrl.signal }, address), expired]);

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
          const { done, value } = await Promise.race([reader.read(), expired]);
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

      if (!looksLikeImage(combined)) {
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
