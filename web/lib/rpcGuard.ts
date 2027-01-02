export const MAX_RPC_BODY_BYTES = 100_000;
export const MAX_GET_LOGS_BLOCK_SPAN = 100n;
export const MAX_RPC_CACHE_ENTRIES = 500;
/** Per internet address. People on one phone network or Wi-Fi share an address, so this fits several busy visitors. */
export const RPC_RATE_LIMIT_MAX_REQUESTS = 400;
export const RPC_RATE_LIMIT_WINDOW_MS = 60_000;
export const MAX_RATE_LIMIT_IPS = 2_000;

export const MAX_GET_LOGS_ADDRESSES = 100;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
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

/**
 * Extra limits for the other proxied methods: no full blocks, no state overrides, no contract
 * creation, and bounded fee history. The site itself never needs any of these.
 */
export function validateRpcParams(method: string, params: unknown): { ok: true } | { ok: false; error: string } {
  if (method === "eth_getLogs") {
    const range = validateGetLogsParams(params);
    if (!range.ok) return range;
    // Without a contract address a node has to search every contract on the chain.
    const { address } = (params as { address?: unknown }[])[0]!;
    const addresses = Array.isArray(address) ? address : [address];
    const valid = addresses.length > 0 && addresses.length <= MAX_GET_LOGS_ADDRESSES && addresses.every((a) => typeof a === "string" && ADDRESS_RE.test(a));
    return valid ? { ok: true } : { ok: false, error: "eth_getLogs requires a contract address" };
  }
  if (params !== undefined && params !== null && !Array.isArray(params)) return { ok: false, error: "params must be a list" };
  const list = (params ?? []) as unknown[];
  if (method === "eth_getBlockByNumber" || method === "eth_getBlockByHash") {
    return list.length > 2 || (list[1] !== undefined && list[1] !== false) ? { ok: false, error: "Full blocks are not available here" } : { ok: true };
  }
  if (method === "eth_call" || method === "eth_estimateGas") {
    const tx = list[0] as { to?: unknown } | null | undefined;
    if (!tx || typeof tx !== "object" || typeof tx.to !== "string" || !ADDRESS_RE.test(tx.to)) {
      return { ok: false, error: method + " requires a contract address" };
    }
    if (list.length > 2) return { ok: false, error: method + " does not allow overrides" };
    return { ok: true };
  }
  if (method === "eth_feeHistory" && !(Number(list[0]) >= 1 && Number(list[0]) <= 128)) return { ok: false, error: "eth_feeHistory allows at most 128 blocks" };
  if (method === "eth_getTransactionCount") {
    const block = list[1];
    const blockOk = block === undefined || (typeof block === "string" && (SAFE_BLOCK_TAGS.has(block) || HEX_QUANTITY_RE.test(block)));
    if (list.length > 2 || typeof list[0] !== "string" || !ADDRESS_RE.test(list[0]) || !blockOk) {
      return { ok: false, error: "eth_getTransactionCount requires an address" };
    }
  }
  return { ok: true };
}

const CALL_FIELDS = new Set(["from", "to", "data", "input", "value", "gas", "gasPrice", "maxFeePerGas", "maxPriorityFeePerGas", "nonce", "type", "chainId", "accessList"]);
const LOG_FIELDS = new Set(["address", "topics", "fromBlock", "toBlock", "blockHash"]);
const MAX_PARAMS_DEPTH = 6;

function shallowEnough(value: unknown, depth = MAX_PARAMS_DEPTH): boolean {
  if (value === null || typeof value !== "object") return true;
  return depth > 0 && Object.values(value).every((v) => shallowEnough(v, depth - 1));
}

/**
 * The request that is sent on, built again from the parts that were checked. The visitor's own text is never
 * forwarded: some nodes ignore upper and lower case in names, so {"method": allowed, "Method": other} would
 * run the second one, and its answer would be cached for everybody under the first. Null when there are
 * fields a node could read differently.
 */
export function canonicalRpcBody(method: string, params: unknown): string | null {
  const list = (params ?? []) as unknown[];
  if (!shallowEnough(list)) return null;
  const fields = method === "eth_getLogs" ? LOG_FIELDS : method === "eth_call" || method === "eth_estimateGas" ? CALL_FIELDS : null;
  if (fields && !Object.keys(list[0] as object).every((name) => fields.has(name))) return null;
  return JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: list });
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

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
export function expandIpv6(raw: string): number[] | null {
  let ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const b = v4.slice(2).map(Number);
    if (b.some((n) => n > 255)) return null;
    ip = v4[1] + ((b[0]! << 8) | b[1]!).toString(16) + ":" + ((b[2]! << 8) | b[3]!).toString(16);
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":"));
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  const gap = 8 - head.length - tail.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? gap : 0).fill("0"), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

/**
 * Key used to count one visitor. A home or phone connection owns a whole IPv6 /64, so every address
 * in it counts as the same visitor; otherwise anyone could get a new limit by changing address.
 */
export function rateLimitKeyForIp(ip: string): string {
  if (!ip.includes(":")) return ip;
  const g = expandIpv6(ip);
  if (!g) return ip;
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join(".");
  }
  return g.slice(0, 4).map((n) => n.toString(16)).join(":") + "::/64";
}

/**
 * The visitor's address. Vercel sets all three headers itself and discards values sent by the
 * visitor, so they can only be faked when the site runs somewhere else.
 */
export function extractClientIp(headers: Pick<Headers, "get">): string {
  for (const name of ["x-vercel-forwarded-for", "x-real-ip", "x-forwarded-for"]) {
    const first = headers.get(name)?.split(",")[0]?.trim();
    if (first) return rateLimitKeyForIp(first.slice(0, 64));
  }
  return "unknown";
}
