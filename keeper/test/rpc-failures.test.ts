import { test } from "node:test";
import assert from "node:assert/strict";
import { RpcClient, AllEndpointsFailedError } from "../src/rpc.js";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

test("rpc times out on the first endpoint and fails over", async () => {
  const calls: string[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    timeoutMs: 20,
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (url, init) => {
      calls.push(url);
      if (url.includes("a.example")) {
        await new Promise((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }
      return jsonResponse({ result: "0xc4" });
    },
  });
  assert.equal(await client.chainId(), 196);
  assert.ok(calls.includes("https://b.example"));
  assert.ok(client.stats.failovers >= 1);
});

test("rpc fails over on a transport error", async () => {
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (url) => {
      if (url.includes("a.example")) throw new Error("ECONNRESET");
      return jsonResponse({ result: "0x10" });
    },
  });
  assert.equal(await client.blockNumber(), 16n);
  assert.equal(client.stats.failovers, 1);
});

test("rpc honours Retry-After on HTTP 429 before the next round", async () => {
  const sleeps: number[] = [];
  let n = 0;
  const client = new RpcClient({
    urls: ["https://a.example"],
    maxRetries: 2,
    random: () => 0,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    fetchFn: async () => {
      n++;
      if (n === 1) return jsonResponse({}, 429, { "retry-after": "3" });
      return jsonResponse({ result: "0xc4" });
    },
  });
  assert.equal(await client.chainId(), 196);
  assert.ok(sleeps[0]! >= 3000, "sleeps " + sleeps.join(","));
  assert.equal(client.stats.rateLimited, 1);
});

test("rpc sticks to the endpoint that last succeeded", async () => {
  const calls: string[] = [];
  let aDown = true;
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 2,
    sleep: async () => {},
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("a.example") && aDown) return jsonResponse({}, 503);
      return jsonResponse({ result: "0xc4" });
    },
  });
  assert.equal(await client.chainId(), 196);
  aDown = false;
  calls.length = 0;
  assert.equal(await client.chainId(), 196);
  assert.deepEqual(calls, ["https://b.example"]);
});

test("sendRawTransaction does not retry a node-level nonce error on another endpoint", async () => {
  const calls: string[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 3,
    sleep: async () => {},
    fetchFn: async (url) => {
      calls.push(url);
      return jsonResponse({ error: { code: -32000, message: "nonce too low" } });
    },
  });
  await assert.rejects(client.sendRawTransaction("0x01"), /nonce too low/);
  assert.deepEqual(calls, ["https://a.example"]);
});

test("sendRawTransaction fails over on a transport error", async () => {
  const calls: string[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("a.example")) throw new Error("socket hang up");
      return jsonResponse({ result: "0x" + "11".repeat(32) });
    },
  });
  assert.equal(await client.sendRawTransaction("0x01"), "0x" + "11".repeat(32));
  assert.deepEqual(calls, ["https://a.example", "https://b.example"]);
});

test("rpc retries an empty JSON-RPC body and then fails over", async () => {
  const calls: string[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("a.example")) return jsonResponse({});
      return jsonResponse({ result: "0xc4" });
    },
  });
  assert.equal(await client.chainId(), 196);
  assert.ok(calls.includes("https://b.example"));
});

test("rpc gives up with AllEndpointsFailedError after transport failures on every URL", async () => {
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 2,
    sleep: async () => {},
    fetchFn: async () => {
      throw new Error("network down");
    },
  });
  await assert.rejects(client.blockNumber(), AllEndpointsFailedError);
});
