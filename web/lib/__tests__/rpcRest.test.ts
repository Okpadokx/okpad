import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createPublicClient, custom, fallback, http } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { restWhenBusy } = await import("../rpcRest.ts");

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
    const ours = http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...restWhenBusy(() => clock) });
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
