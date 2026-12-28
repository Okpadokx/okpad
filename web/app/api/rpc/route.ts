import { NextRequest } from "next/server";
import { CHAINS, rpcUrlsFor, type ChainKey } from "@/lib/chains";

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

const CACHEABLE = new Set(["eth_chainId", "eth_blockNumber", "eth_gasPrice", "eth_call", "eth_getLogs"]);
const CACHE_TTL_MS = 3_000;
const RPC_TIMEOUT_MS = 4_500;

type CacheEntry = { body: string; expires: number };

const responseCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<{ status: number; body: string }>>();

function jsonError(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

function cacheKey(chain: ChainKey, raw: string): string {
  return `${chain}:${raw}`;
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

  const raw = await request.text();
  if (raw.length > 100_000) return jsonError(413, "Request too large");

  let payload: { method?: unknown };
  try {
    payload = JSON.parse(raw) as { method?: unknown };
  } catch {
    return jsonError(400, "Invalid JSON");
  }
  if (!payload || Array.isArray(payload) || typeof payload.method !== "string" || !ALLOWED_METHODS.has(payload.method)) {
    return jsonError(400, "Unsupported RPC method");
  }

  const cacheable = CACHEABLE.has(payload.method);
  const key = cacheKey(chain, raw);
  if (cacheable) {
    const cached = responseCache.get(key);
    if (cached && cached.expires > Date.now()) {
      return new Response(cached.body, { status: 200, headers: { "content-type": "application/json" } });
    }
    let pending = inflight.get(key);
    if (!pending) {
      pending = forward(chain, raw)
        .then((result) => {
          if (result.status === 200) {
            responseCache.set(key, { body: result.body, expires: Date.now() + CACHE_TTL_MS });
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
      return new Response(shared.body, { status: shared.status, headers: { "content-type": "application/json" } });
    } catch {
      return jsonError(502, "RPC unavailable");
    }
  }

  try {
    const result = await forward(chain, raw);
    return new Response(result.body, { status: result.status, headers: { "content-type": "application/json" } });
  } catch {
    return jsonError(502, "RPC unavailable");
  }
}
