import { test } from "node:test";
import assert from "node:assert/strict";
import { RpcClient } from "../src/rpc.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("sendRawTransaction fails over when the first endpoint returns an empty JSON-RPC body", async () => {
  const calls: string[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("a.example")) return jsonResponse({});
      return jsonResponse({ result: "0x" + "11".repeat(32) });
    },
  });
  assert.equal(await client.sendRawTransaction("0x01"), "0x" + "11".repeat(32));
  assert.deepEqual(calls, ["https://a.example", "https://b.example"]);
});
