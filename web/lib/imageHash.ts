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
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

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

/** Expands an IPv6 literal (including dotted IPv4 tails) into 8 hextets, or null. */
function expandIpv6(ip: string): number[] | null {
  let s = ip.split("%")[0]!;
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = ipv4ToInt(dotted[1]!);
    if (v4 === null) return null;
    s = s.slice(0, -dotted[1]!.length) + ((v4 >>> 16) & 0xffff).toString(16) + ":" + (v4 & 0xffff).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  if ([...head, ...tail].some((n) => Number.isNaN(n))) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...tail];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
}

/** True when an IPv4 or IPv6 address is loopback, private, link-local, metadata, or reserved. */
export function isBlockedIp(raw: string): boolean {
  const ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const kind = isIP(ip.split("%")[0]!);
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
    const h = expandIpv6(ip);
    if (!h) return true;
    if (h.every((x) => x === 0)) return true; // ::
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true; // ::1 loopback
    if ((h[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((h[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0]! & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((h[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    // IPv4-mapped ::ffff:0:0/96, in any textual form (e.g. 0:0:0:0:0:ffff:7f00:1).
    if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // IPv4-translated ::ffff:0:0:0/96 (e.g. ::ffff:0:7f00:1).
    if (h.slice(0, 4).every((x) => x === 0) && h[4] === 0xffff && h[5] === 0) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // Deprecated IPv4-compatible ::/96 (e.g. ::127.0.0.1).
    if (h.slice(0, 6).every((x) => x === 0)) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // NAT64 well-known prefix 64:ff9b::/96 embeds an IPv4 address.
    if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // 6to4 2002::/16 embeds an IPv4 address in the next 32 bits.
    if (h[0] === 0x2002) return isBlockedIp(hextetsToIpv4(h[1]!, h[2]!));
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
  /** Test seam. When set, replaces the pinned HTTPS transport below. */
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  skipCache?: boolean;
  /** Per-request timeout in ms, capped at the default 4 s. Used to fit a shared time budget. */
  timeoutMs?: number;
}

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

/**
 * DNS lookup hook for the outbound socket that never consults DNS: it always
 * returns the address that was validated just before the request. A hostname
 * whose DNS answer changes after validation (DNS rebinding) therefore cannot
 * move the connection to a different address.
 */
export function createPinnedLookup(pinned: PinnedAddress): LookupFunction {
  const fn = (_hostname: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === "function" ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void;
    const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all === true;
    // Answer asynchronously, like dns.lookup.
    queueMicrotask(() => {
      if (all) cb(null, [{ address: pinned.address, family: pinned.family }]);
      else cb(null, pinned.address, pinned.family);
    });
  };
  return fn as unknown as LookupFunction;
}

/** Picks the address the connection is pinned to: the first validated public record. */
export function pickPinnedAddress(records: Array<{ address: string }>): PinnedAddress | null {
  for (const r of records) {
    const address = r.address.trim().replace(/^\[|\]$/g, "").split("%")[0]!;
    const family = isIP(address);
    if ((family === 4 || family === 6) && !isBlockedIp(address)) return { address, family };
  }
  return null;
}

export interface PinnedRequestOptions {
  signal?: AbortSignal;
  /** Defaults to 443. Only tests use another port; URL checks still allow only 443. */
  port?: number;
  /** Extra trusted CA certificates, used by tests with a local certificate. */
  ca?: string | Buffer;
}

/**
 * HTTPS GET that connects only to `pinned`, while TLS still uses the URL hostname
 * for SNI and certificate verification (an IP-literal URL is verified as that IP).
 */
export function pinnedHttpsGet(url: URL, pinned: PinnedAddress, opts: PinnedRequestOptions = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const req = https.request(
      {
        host,
        port: opts.port ?? 443,
        path: url.pathname + url.search,
        method: "GET",
        headers: { Accept: "image/*,*/*;q=0.1", "Accept-Encoding": "identity" },
        lookup: createPinnedLookup(pinned),
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: true,
        ...(opts.ca ? { ca: opts.ca } : {}),
        signal: opts.signal,
      },
      (res) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) for (const item of v) headers.append(k, item);
          else headers.set(k, String(v));
        }
        // fetch() used to decode compressed bodies; do the same so the hash is of the image bytes.
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase().trim();
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
        else if (encoding === "deflate") stream = res.pipe(createInflate());
        else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
        stream.on("error", () => res.destroy());
        if (encoding && encoding !== "identity") {
          headers.delete("content-encoding");
          headers.delete("content-length");
        }
        const status = res.statusCode ?? 502;
        const noBody = status === 204 || status === 205 || status === 304 || status < 200;
        const body = noBody ? null : (Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>);
        resolve(new Response(body, { status, headers }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function cacheSet(key: string, hash: string | null) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, { hash, expiresAt: Date.now() + CACHE_TTL_MS });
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

  let current: URL = initial;
  const ctrl = new AbortController();
  const timeoutMs =
    deps.timeoutMs !== undefined && Number.isFinite(deps.timeoutMs)
      ? Math.max(1, Math.min(TIMEOUT_MS, Math.floor(deps.timeoutMs)))
      : TIMEOUT_MS;
  // A failure caused only by a shortened budget timeout is not cached, so a later call can retry it.
  const cacheFailures = !deps.skipCache && timeoutMs >= TIMEOUT_MS;
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  // Responses that are discarded before their body is read (redirects, errors, oversized
  // Content-Length) are cancelled here so the connection is released right away.
  const open = new Set<Response>();
  const discard = async (res: Response) => {
    open.delete(res);
    try {
      await res.body?.cancel();
    } catch {
      // Already closed or errored.
    }
  };
  const reject = () => {
    if (cacheFailures) cacheSet(cacheKey, null);
    return null;
  };
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (isBlockedHostname(current.hostname)) {
        reject();
        return null;
      }
      const records = await lookupFn(current.hostname).catch(() => []);
      if (records.length === 0 || records.some((r) => isBlockedIp(r.address))) {
        reject();
        return null;
      }

      const pinned = pickPinnedAddress(records);
      if (!pinned) {
        reject();
        return null;
      }

      // Default transport connects to the validated address only (no second DNS lookup).
      // Redirects are returned as-is and re-validated on the next loop iteration.
      const res = deps.fetchFn
        ? await deps.fetchFn(current.toString(), {
            method: "GET",
            redirect: "manual",
            signal: ctrl.signal,
            headers: { Accept: "image/*,*/*;q=0.1" },
          })
        : await pinnedHttpsGet(current, pinned, { signal: ctrl.signal });
      if (res.body) open.add(res);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await discard(res);
        if (!loc || hop === MAX_REDIRECTS) {
          reject();
          return null;
        }
        const nextUrl = normalizeFetchableImageUrl(new URL(loc, current).toString());
        if (!nextUrl) {
          reject();
          return null;
        }
        current = nextUrl;
        continue;
      }

      if (!res.ok) {
        await discard(res);
        reject();
        return null;
      }

      const contentLen = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLen) && contentLen > MAX_BYTES) {
        await discard(res);
        reject();
        return null;
      }
      open.delete(res);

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
            reject();
            return null;
          }
          chunks.push(value);
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > MAX_BYTES) {
          reject();
          return null;
        }
        chunks.push(buf);
        total = buf.byteLength;
      }

      if (total === 0) {
        reject();
        return null;
      }

      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }

      if (!looksLikeImage(res.headers.get("content-type"), combined)) {
        reject();
        return null;
      }

      const hash = "sha256:" + createHash("sha256").update(combined).digest("hex");
      if (!deps.skipCache) cacheSet(cacheKey, hash);
      return hash;
    }
    return null;
  } catch {
    reject();
    return null;
  } finally {
    clearTimeout(timer);
    // Release any response that was not read to the end, and abort the request so the
    // connection closes even when the remote keeps the body open.
    for (const res of open) await discard(res);
    ctrl.abort();
  }
}
