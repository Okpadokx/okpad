import { NextRequest } from "next/server";
import { CHAINS, rpcUrlsFor, type ChainKey } from "@/lib/chains";
import {
  LruResponseCache,
  MAX_RPC_BODY_BYTES,
  MAX_RPC_CACHE_ENTRIES,
  RPC_RATE_LIMIT_MAX_REQUESTS,
  RPC_RATE_LIMIT_WINDOW_MS,
  MAX_RATE_LIMIT_IPS,
  SlidingWindowIpRateLimiter,
  canonicalCacheKey,
  extractClientIp,
  isByteLengthTooLarge,
  isCacheableRpcResponse,
  isContentLengthTooLarge,
  reinjectRpcId,
  validateGetLogsParams,
} from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_METHODS = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_gasPrice",
  "eth_call",
  "eth_getLogs",
  "eth_getBalance",
  "eth_getCode",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
]);

const CACHEABLE = new Set(["eth_chainId", "eth_blockNumber", "eth_gasPrice", "eth_call", "eth_getLogs", "eth_getCode"]);
const LONG_CACHE_METHODS = new Set(["eth_chainId", "eth_getCode"]);
const CACHE_TTL_MS = 3_000;
const LONG_CACHE_TTL_MS = 60_000;
const RPC_TIMEOUT_MS = 4_500;

const responseCache = new LruResponseCache(MAX_RPC_CACHE_ENTRIES);
const ipRateLimiter = new SlidingWindowIpRateLimiter(
  RPC_RATE_LIMIT_MAX_REQUESTS,
  RPC_RATE_LIMIT_WINDOW_MS,
  MAX_RATE_LIMIT_IPS,
);
const inflight = new Map<string, Promise<{ status: number; body: string }>>();

function jsonError(status: number, message: string, extraHeaders?: Record<string, string>) {
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extraHeaders } },
  );
}

async function postRpc(url: string, body: string): Promise<{ status: number; body: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  return { status: response.status, body: await response.text() };
}

async function forward(chain: ChainKey, body: string): Promise<{ status: number; body: string }> {
  const urls = rpcUrlsFor(CHAINS[chain]);
  let lastStatus = 502;
  let lastBody = JSON.stringify({ error: "RPC unavailable" });
  for (const url of urls) {
    try {
      const result = await postRpc(url, body);
      if (result.status === 429 || result.status >= 500) {
        lastStatus = result.status;
        lastBody = result.body;
        continue;
      }
      return result;
    } catch {
      lastStatus = 502;
      lastBody = JSON.stringify({ error: "RPC unavailable" });
    }
  }
  return { status: lastStatus, body: lastBody };
}

export async function POST(request: NextRequest) {
  const chain = request.nextUrl.searchParams.get("chain");
  if (chain !== "mainnet" && chain !== "testnet") return jsonError(400, "Unknown chain");

  // Reject oversized bodies before buffering request text into memory.
  if (isContentLengthTooLarge(request.headers.get("content-length"), MAX_RPC_BODY_BYTES)) {
    return jsonError(413, "Request too large");
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return jsonError(400, "Unable to read request body");
  }
  if (isByteLengthTooLarge(raw, MAX_RPC_BODY_BYTES)) return jsonError(413, "Request too large");

  let payload: { id?: unknown; jsonrpc?: unknown; method?: unknown; params?: unknown };
  try {
    payload = JSON.parse(raw) as { id?: unknown; jsonrpc?: unknown; method?: unknown; params?: unknown };
  } catch {
    return jsonError(400, "Invalid JSON");
  }
  if (!payload || Array.isArray(payload) || typeof payload.method !== "string" || !ALLOWED_METHODS.has(payload.method)) {
    return jsonError(400, "Unsupported RPC method");
  }

  if (payload.method === "eth_getLogs") {
    const check = validateGetLogsParams(payload.params);
    if (!check.ok) {
      return jsonError(400, check.error);
    }
  }

  const cacheable = CACHEABLE.has(payload.method);
  const ttlMs = LONG_CACHE_METHODS.has(payload.method) ? LONG_CACHE_TTL_MS : CACHE_TTL_MS;
  const key = canonicalCacheKey(chain, {
    jsonrpc: payload.jsonrpc,
    method: payload.method,
    params: payload.params,
  });

  if (cacheable) {
    const nowMs = Date.now();
    const cached = responseCache.get(key, nowMs);
    if (cached) {
      return new Response(reinjectRpcId(cached.body, payload.id), {
        status: 200,
        headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
      });
    }
  }

  const ip = extractClientIp(request.headers);
  const limit = ipRateLimiter.allow(ip);
  if (!limit.allowed) {
    return jsonError(429, "Rate limit exceeded", {
      "retry-after": String(limit.retryAfterSec ?? 60),
    });
  }

  if (cacheable) {
    let pending = inflight.get(key);
    if (!pending) {
      pending = forward(chain, raw)
        .then((result) => {
          if (result.status === 200 && isCacheableRpcResponse(result.body)) {
            responseCache.set(key, { body: result.body, expires: Date.now() + ttlMs });
          }
          return result;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, pending);
    }
    try {
      const shared = await pending;
      const body = shared.status === 200 ? reinjectRpcId(shared.body, payload.id) : shared.body;
      return new Response(body, {
        status: shared.status,
        headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
      });
    } catch {
      return jsonError(502, "RPC unavailable");
    }
  }

  try {
    const result = await forward(chain, raw);
    return new Response(result.body, {
      status: result.status,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  } catch {
    return jsonError(502, "RPC unavailable");
  }
}
