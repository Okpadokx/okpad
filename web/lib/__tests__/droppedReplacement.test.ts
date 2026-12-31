/** A node that drops the first hash after a speed-up must still confirm the replacement. */
import assert from "node:assert/strict";
import test from "node:test";
import { createPublicClient, custom, type Hex } from "viem";
import { waitForSuccessfulReceipt } from "../receipts.ts";

const ME = "0x00000000000000000000000000000000000000c1";
const ROUTER = "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca";
const SENT = `0x${"a".repeat(64)}` as Hex;
const NEXT = `0x${"b".repeat(64)}` as Hex;
const DATA = "0x1234" as Hex;
const zero = `0x${"0".repeat(64)}`;

function droppedClient(next: { to: string; value: string; input: string }) {
  const mined = {
    hash: NEXT,
    from: ME,
    to: next.to,
    nonce: "0x5",
    value: next.value,
    input: next.input,
    gas: "0x5208",
    gasPrice: "0x2",
    type: "0x0",
    chainId: "0xc4",
    blockHash: zero,
    blockNumber: "0x65",
    transactionIndex: "0x0",
    v: "0x1",
    r: "0x1",
    s: "0x1",
  };
  return createPublicClient({
    pollingInterval: 5,
    transport: custom({
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === "eth_blockNumber") return "0x65";
        if (method === "eth_chainId") return "0xc4";
        // The first hash is gone, the way a local fork answers after a replacement.
        if (method === "eth_getTransactionByHash") return null;
        if (method === "eth_getBlockByNumber") {
          return { number: "0x65", hash: zero, timestamp: "0x1", transactions: params?.[1] ? [mined] : [NEXT] };
        }
        if (method === "eth_getTransactionReceipt") {
          if (params?.[0] !== NEXT) return null;
          return {
            transactionHash: NEXT,
            status: "0x1",
            blockNumber: "0x65",
            blockHash: zero,
            from: ME,
            to: next.to,
            logs: [],
            gasUsed: "0x1",
            cumulativeGasUsed: "0x1",
            effectiveGasPrice: "0x1",
            transactionIndex: "0x0",
            type: "0x0",
          };
        }
        throw new Error("unexpected " + method);
      },
    }),
  });
}

const hint = { from: ME as `0x${string}`, nonce: 5, to: ROUTER as `0x${string}`, data: DATA, value: 1n };

test("a sped-up trade still confirms when the node drops the first hash", async () => {
  const receipt = await waitForSuccessfulReceipt(
    droppedClient({ to: ROUTER, value: "0x1", input: DATA }) as never,
    SENT,
    "Trade",
    hint,
  );
  assert.equal(receipt.transactionHash, NEXT);
});

test("a different replacement is not treated as the original trade when the first hash is gone", async () => {
  await assert.rejects(
    () => waitForSuccessfulReceipt(droppedClient({ to: ME, value: "0x0", input: "0x" }) as never, SENT, "Trade", hint),
    /TX_REPLACED/,
  );
});
