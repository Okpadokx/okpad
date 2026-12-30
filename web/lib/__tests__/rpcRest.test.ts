import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createPublicClient, custom, fallback, http } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { ownRpcRules } = await import("../rpcRest.ts");

test("after 'too many requests' the next source answers and ours is left alone for 30 seconds", async () => {
  const real = globalThis.fetch;
  let asked = 0;
  let status = 429;
  let clock = 1_000_000;
  globalThis.fetch = (async () => {
    asked += 1;
    return status === 200
      ? new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }), { status, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ error: "Rate limit exceeded" }), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const ours = http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...ownRpcRules(() => clock) });
    const client = createPublicClient({ transport: fallback([ours, custom({ request: async () => "0x2" })]), cacheTime: 0 });
    for (let i = 0; i < 10; i += 1) assert.equal(await client.getGasPrice(), 2n);
    assert.equal(asked, 1, "one refused request, not ten");
    status = 200;
    clock += 30_001;
    assert.equal(await client.getGasPrice(), 1n, "used again after the break");

    status = 400;
    assert.equal(await client.getGasPrice(), 2n);
    status = 200;
    assert.equal(await client.getGasPrice(), 1n, "other errors do not start a break");
  } finally {
    globalThis.fetch = real;
  }
});

test("a transaction that is slow to confirm never sends our server a request it refuses", async () => {
  const { validateRpcParams } = await import("../rpcGuard.ts");
  const real = globalThis.fetch;
  const hash = `0x${"ab".repeat(32)}` as const;
  const zero = `0x${"00".repeat(32)}`;
  const from = "0x00000000000000000000000000000000000000c1";
  const tx = { hash, from, to: from, nonce: "0x1", value: "0x0", input: "0x", gas: "0x5208", gasPrice: "0x1", type: "0x0", blockHash: null, blockNumber: null, transactionIndex: null, v: "0x1b", r: "0x1", s: "0x1", chainId: "0xc4" };
  const block = (n: string) => ({ number: n, hash: zero, parentHash: zero, timestamp: "0x1", transactions: [], gasLimit: "0x1", gasUsed: "0x0", baseFeePerGas: "0x1", size: "0x1", difficulty: "0x0", logsBloom: "0x", nonce: "0x0", uncles: [] });
  const receipt = { transactionHash: hash, status: "0x1", blockNumber: "0x13", blockHash: zero, transactionIndex: "0x0", from, to: from, gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", logs: [], logsBloom: "0x", type: "0x0", contractAddress: null };
  let head = 0x10;
  const full: string[] = [];
  const refused: string[] = [];
  globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const { id, method, params } = JSON.parse(String(init!.body)) as { id: number; method: string; params: unknown[] };
    const answer = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json" } });
    if (url.includes("/api/rpc") && !validateRpcParams(method, params).ok) {
      refused.push(method);
      return new Response(JSON.stringify({ error: "Bad" }), { status: 400 });
    }
    if (method === "eth_blockNumber") return answer("0x" + (head += 1).toString(16));
    if (method === "eth_getTransactionByHash") return answer(tx);
    if (method === "eth_getTransactionReceipt") return answer(head >= 0x13 ? receipt : null);
    if (method === "eth_getBlockByNumber") {
      if (params[1] === true) full.push(url);
      return answer(block(String(params[0])));
    }
    return answer("0x0");
  }) as typeof fetch;
  try {
    const { waitForSuccessfulReceipt } = await import("../receipts.ts");
    const client = createPublicClient({
      pollingInterval: 5, cacheTime: 0,
      transport: fallback([http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...ownRpcRules() }), http("https://rpc.example", { retryCount: 0 })]),
    });
    const done = await waitForSuccessfulReceipt(client as never, hash);
    assert.equal(done.transactionHash, hash);
    assert.ok(full.length > 0, "the test must reach the whole-block request");
    assert.ok(full.every((url) => url.startsWith("https://rpc.example")), "whole blocks come from the public node");
    assert.deepEqual(refused, []);
  } finally {
    globalThis.fetch = real;
  }
});
