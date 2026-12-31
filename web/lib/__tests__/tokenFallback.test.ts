import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import type { TokenRow } from "../rpc.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { readSwapHistory } = await import("../rpc.ts");

test("strict swap history reports log failures and still accepts a successful empty result", async () => {
  const originalFetch = globalThis.fetch;
  let failLogs = true;
  let logRequests = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string"
      ? init.body
      : typeof input === "object" && "clone" in input
        ? await input.clone().text()
        : "";
    const request = JSON.parse(body) as { id: number; method: string };
    if (request.method === "eth_blockNumber") return Response.json({ jsonrpc: "2.0", id: request.id, result: "0x1000" });
    if (request.method === "eth_getLogs") {
      logRequests++;
      return Response.json(failLogs
        ? { jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "simulated log failure" } }
        : { jsonrpc: "2.0", id: request.id, result: [] });
    }
    throw new Error("Unexpected RPC method " + request.method);
  }) as typeof fetch;
  const token = { address: ("0x" + "11".repeat(20)), pool: ("0x" + "22".repeat(20)) } as unknown as TokenRow;
  try {
    assert.deepEqual(await readSwapHistory("mainnet", [token]), []);
    await assert.rejects(readSwapHistory("mainnet", [token], true));
    assert.ok(logRequests > 0);
    failLogs = false;
    assert.deepEqual(await readSwapHistory("mainnet", [token], true), []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("token view state is keyed by both chain and address", () => {
  const source = readFileSync(new URL("../../components/TokenView.tsx", import.meta.url), "utf8");
  assert.match(source, /initialSnapshot=\{chainKey === "mainnet" \? props\.initialSnapshot : null\}/);
  assert.match(source, /<TokenViewContent key=\{chainKey \+ ":" \+ props\.rawAddress\.toLowerCase\(\)\}/);
});
