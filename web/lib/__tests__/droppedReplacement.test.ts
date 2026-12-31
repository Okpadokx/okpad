/** A node that drops the first hash after a speed-up must still confirm the replacement. */
import assert from "node:assert/strict";
import test from "node:test";
import { createPublicClient, custom, type Hex } from "viem";
import { pendingTradeHint, readPendingTrade, rememberPendingTrade } from "../pendingTrade.ts";
import { waitForSuccessfulReceipt } from "../receipts.ts";

const ME = "0x00000000000000000000000000000000000000c1";
const ROUTER = "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca";
const SENT = `0x${"a".repeat(64)}` as Hex;
const NEXT = `0x${"b".repeat(64)}` as Hex;
const DATA = "0x1234" as Hex;
const zero = `0x${"0".repeat(64)}`;

function droppedClient(next: { to: string; value: string; input: string }, latest = "0x65") {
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
        if (method === "eth_blockNumber") return latest;
        if (method === "eth_chainId") return "0xc4";
        // The first hash is gone, the way a local fork answers after a replacement.
        if (method === "eth_getTransactionByHash") return null;
        if (method === "eth_getBlockByNumber") {
          return { number: params?.[0], hash: zero, timestamp: "0x1", transactions: params?.[0] === "0x65" ? (params?.[1] ? [mined] : [NEXT]) : [] };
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

test("a replacement mined before the first receipt poll is found", async () => {
  const receipt = await waitForSuccessfulReceipt(
    droppedClient({ to: ROUTER, value: "0x1", input: DATA }, "0x66") as never,
    SENT,
    "Trade",
    { ...hint, fromBlock: 0x64n },
  );
  assert.equal(receipt.transactionHash, NEXT);
});

test("a cancellation mined before the first receipt poll is rejected", async () => {
  await assert.rejects(
    () => waitForSuccessfulReceipt(
      droppedClient({ to: ME, value: "0x0", input: "0x" }, "0x66") as never,
      SENT,
      "Trade",
      { ...hint, fromBlock: 0x64n },
    ),
    /TX_REPLACED/,
  );
});

test("polling advances past scanned blocks and retries an unindexed replacement", async () => {
  const blocks: bigint[] = [];
  let height = 0x64n;
  let receiptReads = 0;
  const client = {
    pollingInterval: 1,
    getBlockNumber: async () => height++,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
      blocks.push(blockNumber);
      return { transactions: blockNumber === 0x66n ? [
        { hash: NEXT, from: ME, nonce: 5, to: ROUTER, value: 1n, input: DATA },
      ] : [] };
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      if (hash !== NEXT || receiptReads++ === 0) throw new Error("not indexed");
      return { transactionHash: NEXT, status: "success" };
    },
  };
  const receipt = await waitForSuccessfulReceipt(client as never, SENT, "Trade", { ...hint, fromBlock: 0x64n });
  assert.equal(receipt.transactionHash, NEXT);
  assert.deepEqual(blocks, [0x64n, 0x65n, 0x66n, 0x66n]);
});

test("a reload that keeps the send block finds a replacement mined before the page came back", async () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  rememberPendingTrade({
    hash: SENT,
    account: ME,
    token: ROUTER,
    side: "buy",
    paid: "0.1 OKB",
    native: true,
    sentAt: Date.now(),
    fromBlock: "100",
    nonce: 5,
    to: ROUTER,
    data: DATA,
    value: "1",
  }, storage);
  const pending = readPendingTrade(ME, ROUTER, Date.now(), storage);
  assert.ok(pending);
  const hintFromReload = pendingTradeHint(pending);
  assert.equal(hintFromReload?.fromBlock, 0x64n);
  const receipt = await waitForSuccessfulReceipt(
    droppedClient({ to: ROUTER, value: "0x1", input: DATA }, "0x66") as never,
    SENT,
    "Trade",
    hintFromReload,
  );
  assert.equal(receipt.transactionHash, NEXT);
});
