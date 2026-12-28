import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPSTREAM = {
  mainnet: process.env.NEXT_PUBLIC_MAINNET_RPC_URL || "https://rpc.xlayer.tech",
  testnet: process.env.NEXT_PUBLIC_TESTNET_RPC_URL || "https://testrpc.xlayer.tech/terigon",
} as const;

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

const MIN_GAP_MS = 160;
let upstreamQueue: Promise<void> = Promise.resolve();
let lastUpstreamAt = 0;

function enqueueUpstream<T>(task: () => Promise<T>): Promise<T> {
  const run = upstreamQueue.then(async () => {
    const wait = Math.max(0, MIN_GAP_MS - (Date.now() - lastUpstreamAt));
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastUpstreamAt = Date.now();
    return task();
  });
  upstreamQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function jsonError(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

async function forward(url: string, body: string): Promise<Response> {
  let lastStatus = 502;
  let lastText = JSON.stringify({ error: "RPC unavailable" });
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await enqueueUpstream(() =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        cache: "no-store",
      }),
    );
    const text = await response.text();
    lastStatus = response.status;
    lastText = text;
    if (response.ok) {
      return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
    }
    if (response.status !== 429 && response.status < 500) {
      return new Response(text, { status: response.status, headers: { "content-type": "application/json" } });
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  return new Response(lastText, { status: lastStatus, headers: { "content-type": "application/json" } });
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

  try {
    return await forward(UPSTREAM[chain], raw);
  } catch {
    return jsonError(502, "RPC unavailable");
  }
}
