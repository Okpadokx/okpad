export const MAX_RPC_BODY_BYTES = 100_000;
export const MAX_GET_LOGS_BLOCK_SPAN = 100n;
export const MAX_RPC_CACHE_ENTRIES = 500;
export const RPC_RATE_LIMIT_MAX_REQUESTS = 120;
export const RPC_RATE_LIMIT_WINDOW_MS = 60_000;
export const MAX_RATE_LIMIT_IPS = 2_000;

const HEX_QUANTITY_RE = /^0x[0-9a-fA-F]+$/;
const SAFE_BLOCK_TAGS = new Set(["latest", "pending", "safe", "finalized"]);

export function isContentLengthTooLarge(
  headerValue: string | null | undefined,
  maxBytes = MAX_RPC_BODY_BYTES,
): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (!/^\d+$/.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > maxBytes;
}

export function isByteLengthTooLarge(raw: string, maxBytes = MAX_RPC_BODY_BYTES): boolean {
  return Buffer.byteLength(raw, "utf8") > maxBytes;
}

export function validateGetLogsParams(
  params: unknown,
  maxSpan = MAX_GET_LOGS_BLOCK_SPAN,
): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(params) || params.length === 0) {
    return { ok: false, error: "eth_getLogs requires a filter object" };
  }
  const filter = params[0];
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) {
    return { ok: false, error: "eth_getLogs filter must be an object" };
  }
  const obj = filter as Record<string, unknown>;
  const fromBlock = obj.fromBlock;
  const toBlock = obj.toBlock;
  const blockHash = obj.blockHash;

  if (blockHash !== undefined) {
    if (typeof blockHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(blockHash)) {
      return { ok: false, error: "eth_getLogs blockHash must be a 32-byte hex string" };
    }
    if (fromBlock !== undefined || toBlock !== undefined) {
      return { ok: false, error: "eth_getLogs cannot combine blockHash with block range" };
    }
    return { ok: true };
  }

  const fromStr = typeof fromBlock === "string" ? fromBlock.trim().toLowerCase() : "";
  const toStr = typeof toBlock === "string" ? toBlock.trim().toLowerCase() : "";

  if (fromStr === "earliest" || toStr === "earliest") {
    return { ok: false, error: "eth_getLogs does not allow earliest block" };
  }

  if (!fromStr) {
    return { ok: false, error: "eth_getLogs requires explicit fromBlock" };
  }

  if (SAFE_BLOCK_TAGS.has(fromStr)) {
    if (!toStr || toStr === fromStr) {
      return { ok: true };
    }
    return { ok: false, error: "eth_getLogs tag range is invalid" };
  }

  if (!HEX_QUANTITY_RE.test(fromStr)) {
    return { ok: false, error: "eth_getLogs fromBlock must be a hex block number" };
  }

  if (!toStr || !HEX_QUANTITY_RE.test(toStr)) {
    return { ok: false, error: "eth_getLogs requires bounded hex toBlock" };
  }

  let fromNum: bigint;
  let toNum: bigint;
  try {
    fromNum = BigInt(fromStr);
    toNum = BigInt(toStr);
  } catch {
    return { ok: false, error: "eth_getLogs invalid block number" };
  }

  if (toNum < fromNum) {
    return { ok: false, error: "eth_getLogs toBlock must be >= fromBlock" };
  }

  if (toNum - fromNum > maxSpan) {
    return { ok: false, error: `eth_getLogs block span exceeds max ${maxSpan.toString()} blocks` };
  }

  return { ok: true };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function canonicalCacheKey(
  chain: string,
  payload: { method: string; params?: unknown; jsonrpc?: unknown },
): string {
  const canonical = {
    jsonrpc: typeof payload.jsonrpc === "string" ? payload.jsonrpc : "2.0",
    method: payload.method,
    params: payload.params ?? [],
  };
  return `${chain}:${stableStringify(canonical)}`;
}

export function reinjectRpcId(cachedBody: string, requestId: unknown): string {
  try {
    const parsed = JSON.parse(cachedBody) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return cachedBody;
    }
    const nextId =
      typeof requestId === "string" || typeof requestId === "number" || requestId === null
        ? requestId
        : null;
    parsed.id = nextId;
    return JSON.stringify(parsed);
  } catch {
    return cachedBody;
  }
}

export type RpcCacheEntry = { body: string; expires: number };

export class LruResponseCache {
  private readonly store = new Map<string, RpcCacheEntry>();

  private readonly maxEntries: number;

  constructor(maxEntries = MAX_RPC_CACHE_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.store.size;
  }

  get(key: string, nowMs = Date.now()): RpcCacheEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expires <= nowMs) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency for strict LRU ordering
    this.store.delete(key);
    this.store.set(key, entry);
    return entry;
  }

  set(key: string, entry: RpcCacheEntry, nowMs = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      for (const [k, existing] of this.store) {
        if (existing.expires <= nowMs) this.store.delete(k);
      }
      while (this.store.size >= this.maxEntries) {
        const oldest = this.store.keys().next().value;
        if (!oldest) break;
        this.store.delete(oldest);
      }
    }
    this.store.set(key, entry);
  }

  clear(): void {
    this.store.clear();
  }
}

export class SlidingWindowIpRateLimiter {
  private readonly hitsByIp = new Map<string, number[]>();

  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxIps: number;

  constructor(
    maxRequests = RPC_RATE_LIMIT_MAX_REQUESTS,
    windowMs = RPC_RATE_LIMIT_WINDOW_MS,
    maxIps = MAX_RATE_LIMIT_IPS,
  ) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxIps = maxIps;
  }

  get trackedIpCount(): number {
    return this.hitsByIp.size;
  }

  allow(ip: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec?: number } {
    const key = ip.trim() || "unknown";
    const cutoff = nowMs - this.windowMs;
    const existing = this.hitsByIp.get(key);
    const active = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (active.length >= this.maxRequests) {
      // Refresh recency and reject
      this.hitsByIp.delete(key);
      this.hitsByIp.set(key, active);
      const oldestInWindow = active[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + this.windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }

    if (!this.hitsByIp.has(key) && this.hitsByIp.size >= this.maxIps) {
      for (const [k, list] of this.hitsByIp) {
        if (list.every((ts) => ts <= cutoff)) this.hitsByIp.delete(k);
      }
      while (this.hitsByIp.size >= this.maxIps) {
        const oldestIp = this.hitsByIp.keys().next().value;
        if (!oldestIp) break;
        this.hitsByIp.delete(oldestIp);
      }
    }

    active.push(nowMs);
    this.hitsByIp.delete(key);
    this.hitsByIp.set(key, active);
    return { allowed: true };
  }

  clear(): void {
    this.hitsByIp.clear();
  }
}

export function isCacheableRpcResponse(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    if ("error" in parsed && parsed.error !== undefined && parsed.error !== null) return false;
    return "result" in parsed && parsed.result !== undefined;
  } catch {
    return false;
  }
}

export function extractClientIp(headers: Pick<Headers, "get">): string {
  const vercelForwarded = headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}
