import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { RpcClient } from "../src/rpc.js";
import { TxExecutor } from "../src/tx.js";

const KEY = ("0x" + "01".repeat(32)) as Hex;
const TO = "0x00000000000000000000000000000000000000aa" as const;

function executor(handler: (method: string, params: any[]) => unknown, timeoutMs = 30) {
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    maxRetries: 1,
    fetchFn: async (_url, init) => {
      const { method, params } = JSON.parse(String(init.body));
      try {
        return Response.json({ result: handler(method, params) });
      } catch (e: any) {
        return Response.json({ error: { code: e?.code ?? -32000, message: e instanceof Error ? e.message : String(e) } });
      }
    },
  });
  return new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: false,
    account: privateKeyToAccount(KEY),
    gasLimitBufferBps: 12_000n,
    txTimeoutMs: timeoutMs,
    maxAttempts: 1,
    sleep: async () => {},
  });
}

test("already known broadcast still waits for the receipt and confirms", async () => {
  let hash = "";
  const ex = executor((method, params) => {
    if (method === "eth_call") return "0x";
    if (method === "eth_estimateGas") return "0x186a0";
    if (method === "eth_getTransactionCount") return "0x5";
    if (method === "eth_gasPrice") return "0x1";
    if (method === "eth_sendRawTransaction") {
      hash = keccak256(params[0]);
      throw Object.assign(new Error("already known"), { code: -32000 });
    }
    if (method === "eth_getTransactionReceipt") {
      return hash ? { transactionHash: hash, status: "0x1", blockNumber: "0x1", gasUsed: "0x1" } : null;
    }
    throw new Error("unexpected " + method);
  });
  const outcome = await ex.execute({ to: TO, data: "0x", label: "claim" });
  assert.equal(outcome.status, "confirmed");
});

test("nonce too low with a matching receipt confirms instead of failing", async () => {
  let hash = "";
  const ex = executor((method, params) => {
    if (method === "eth_call") return "0x";
    if (method === "eth_estimateGas") return "0x186a0";
    if (method === "eth_getTransactionCount") return "0x5";
    if (method === "eth_gasPrice") return "0x1";
    if (method === "eth_sendRawTransaction") {
      hash = keccak256(params[0]);
      throw Object.assign(new Error("nonce too low"), { code: -32000 });
    }
    if (method === "eth_getTransactionReceipt") {
      return { transactionHash: hash, status: "0x1", blockNumber: "0x1", gasUsed: "0x1" };
    }
    throw new Error("unexpected " + method);
  });
  const outcome = await ex.execute({ to: TO, data: "0x", label: "claim" });
  assert.equal(outcome.status, "confirmed");
});

test("insufficient funds fails the send and does not report pending", async () => {
  const ex = executor((method) => {
    if (method === "eth_call") return "0x";
    if (method === "eth_estimateGas") return "0x186a0";
    if (method === "eth_getTransactionCount") return "0x5";
    if (method === "eth_gasPrice") return "0x1";
    if (method === "eth_sendRawTransaction") throw Object.assign(new Error("insufficient funds for gas"), { code: -32000 });
    if (method === "eth_getTransactionReceipt") return null;
    throw new Error("unexpected " + method);
  });
  const outcome = await ex.execute({ to: TO, data: "0x", label: "claim" });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.reason ?? "", /insufficient funds/);
});

test("receipt timeout returns pending and does not send a second nonce", async () => {
  const nonces: number[] = [];
  const { parseTransaction } = await import("viem");
  const ex = executor((method, params) => {
    if (method === "eth_call") return "0x";
    if (method === "eth_estimateGas") return "0x186a0";
    if (method === "eth_getTransactionCount") return "0x5";
    if (method === "eth_gasPrice") return "0x1";
    if (method === "eth_sendRawTransaction") {
      nonces.push(parseTransaction(params[0]).nonce ?? -1);
      return keccak256(params[0]);
    }
    if (method === "eth_getTransactionReceipt") return null;
    throw new Error("unexpected " + method);
  }, 15);
  const outcome = await ex.execute({ to: TO, data: "0x", label: "claim" });
  assert.equal(outcome.status, "pending");
  assert.deepEqual([...new Set(nonces)], [5]);
});
