#!/usr/bin/env node
/**
 * Probe the public X Layer Mainnet RPC endpoints used by OKPad.
 * Reports chain id, block height, latency, and whether Multicall3 has bytecode.
 */
const ENDPOINTS = ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"];
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const EXPECTED_CHAIN_ID = 196n;

async function rpc(url, method, params) {
  const started = performance.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  const latencyMs = Math.round(performance.now() - started);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  return { result: body.result, latencyMs };
}

let failed = 0;
for (const url of ENDPOINTS) {
  try {
    const chain = await rpc(url, "eth_chainId", []);
    const block = await rpc(url, "eth_blockNumber", []);
    const code = await rpc(url, "eth_getCode", [MULTICALL3, "latest"]);
    const chainId = BigInt(chain.result);
    const blockNumber = BigInt(block.result);
    const hasMulticall = typeof code.result === "string" && code.result !== "0x" && code.result.length > 2;
    const ok = chainId === EXPECTED_CHAIN_ID && hasMulticall && blockNumber > 79_646_597n;
    if (!ok) failed += 1;
    console.log(
      JSON.stringify({
        url,
        ok,
        chainId: chainId.toString(),
        blockNumber: blockNumber.toString(),
        latencyMs: Math.max(chain.latencyMs, block.latencyMs, code.latencyMs),
        multicall3: hasMulticall,
      }),
    );
  } catch (err) {
    failed += 1;
    console.log(JSON.stringify({ url, ok: false, error: err instanceof Error ? err.message : String(err) }));
  }
}

if (failed > 0) process.exit(1);
