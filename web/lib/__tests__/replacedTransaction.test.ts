/** Someone cancels or speeds up a sent transaction in the wallet. viem then returns the receipt of the other one. */
import assert from "node:assert/strict";
import test from "node:test";
import { createPublicClient, custom, type Hex } from "viem";
import { register } from "node:module";
import { plainActionError } from "../formErrors.ts";
import { waitForSuccessfulReceipt } from "../receipts.ts";
import { tradeErrorMessage } from "../tradeChecks.ts";

const ME = "0x00000000000000000000000000000000000000c1";
const FACTORY = "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529";
const SENT = `0x${"a".repeat(64)}` as Hex;
const OTHER = `0x${"b".repeat(64)}` as Hex;
const zero = `0x${"0".repeat(64)}`;

function clientWhere(other: { to: string; value: string; input: string }) {
  const tx = (hash: string, fields: object, mined: boolean) => ({
    hash, from: ME, nonce: "0x5", gas: "0x5208", gasPrice: "0x1", type: "0x0", chainId: "0xc4", v: "0x1", r: "0x1", s: "0x1",
    blockHash: mined ? zero : null, blockNumber: mined ? "0x65" : null, transactionIndex: mined ? "0x0" : null, ...fields,
  });
  let asked = 0;
  return createPublicClient({
    pollingInterval: 5,
    transport: custom({
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === "eth_blockNumber") return "0x" + (100 + Math.min(1, asked++)).toString(16);
        if (method === "eth_getTransactionByHash") return tx(SENT, { to: FACTORY, value: "0x1", input: "0x1234" }, false);
        if (method === "eth_getTransactionCount") return "0x6";
        if (method === "eth_getBlockByNumber") return { number: "0x65", hash: zero, timestamp: "0x1", transactions: [tx(OTHER, other, true)] };
        if (method === "eth_getTransactionReceipt")
          return params![0] === OTHER ? { transactionHash: OTHER, status: "0x1", blockNumber: "0x65", blockHash: zero, from: ME, to: other.to, logs: [], gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", transactionIndex: "0x0", type: "0x0" } : null;
        throw new Error("unexpected " + method);
      },
    }),
  });
}

test("a transaction cancelled in the wallet is not reported as confirmed", async () => {
  const error = await waitForSuccessfulReceipt(clientWhere({ to: ME, value: "0x0", input: "0x" }) as never, SENT, "Claim").then(
    () => assert.fail("a cancelled transaction was treated as confirmed"),
    (err: Error) => err,
  );
  register("../../scripts/ts-ext-loader.mjs", import.meta.url);
  const { walletErrorMessage } = await import("../wallet.ts");
  assert.equal(walletErrorMessage(error, "x"), plainActionError(error, "x"));
  assert.equal(plainActionError(error, "x"), "The transaction was cancelled or replaced in your wallet, so it didn't go through. You can try again.");
  assert.equal(
    tradeErrorMessage(error, { side: "buy", symbol: "HCAT", payout: "OKB", stage: "sent" }),
    "The transaction was cancelled or replaced in your wallet. Nothing was bought.",
  );
});

test("a sped up transaction still counts", async () => {
  const receipt = await waitForSuccessfulReceipt(clientWhere({ to: FACTORY, value: "0x1", input: "0x1234" }) as never, SENT);
  assert.equal(receipt.transactionHash, OTHER);
});
