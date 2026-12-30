import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { waitForSuccessfulReceipt } from "../receipts.ts";
import { plainActionError } from "../formErrors.ts";
const REPLACED_MESSAGE = "The transaction was cancelled or replaced in your wallet, so it was not completed.";
import { tradeErrorMessage } from "../tradeChecks.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { walletErrorMessage } = await import("../wallet.ts");

/** A client whose wait reports the given replacement reason, then returns a successful receipt for the replacement. */
function clientReplacedBy(reason: string | null, status = "success") {
  return {
    waitForTransactionReceipt: async (options: { onReplaced?: (replacement: { reason: string }) => void }) => {
      if (reason) options.onReplaced?.({ reason });
      return { status, transactionHash: reason ? "0x2" : "0x1" };
    },
  };
}

test("a transaction cancelled in the wallet is not reported as completed", async () => {
  await assert.rejects(() => waitForSuccessfulReceipt(clientReplacedBy("cancelled") as never, "0x1" as never, "Trade"), /TX_REPLACED/);
});

test("a transaction replaced by a different one in the wallet is not reported as completed", async () => {
  await assert.rejects(() => waitForSuccessfulReceipt(clientReplacedBy("replaced") as never, "0x1" as never, "Launch"), /TX_REPLACED/);
});

test("a repriced transaction is the same transaction and still completes", async () => {
  const receipt = await waitForSuccessfulReceipt(clientReplacedBy("repriced") as never, "0x1" as never, "Trade");
  assert.equal(receipt.status, "success");
});

test("an unchanged successful transaction completes, and a reverted one fails", async () => {
  const receipt = await waitForSuccessfulReceipt(clientReplacedBy(null) as never, "0x1" as never, "Trade");
  assert.equal(receipt.status, "success");
  await assert.rejects(() => waitForSuccessfulReceipt(clientReplacedBy(null, "reverted") as never, "0x1" as never, "Trade"), /failed on X Layer/);
  await assert.rejects(() => waitForSuccessfulReceipt(clientReplacedBy("repriced", "reverted") as never, "0x1" as never, "Trade"), /failed on X Layer/);
});

test("a cancelled replacement that reverted is reported as not completed", async () => {
  await assert.rejects(() => waitForSuccessfulReceipt(clientReplacedBy("cancelled", "reverted") as never, "0x1" as never, "Claim"), /TX_REPLACED|failed on X Layer/);
});

test("cancelled or replaced transactions get a plain not-completed message in every flow", () => {
  const err = new Error("TX_REPLACED");
  assert.equal(plainActionError(err, "fallback"), REPLACED_MESSAGE);
  assert.match(REPLACED_MESSAGE, /not completed/);
  assert.equal(walletErrorMessage(err, "fallback"), REPLACED_MESSAGE);
  assert.match(tradeErrorMessage(err, { side: "buy", symbol: "TKN", payout: "OKB", stage: "sent" }), /cancelled or replaced.*Nothing was bought/);
  assert.match(tradeErrorMessage(err, { side: "sell", symbol: "TKN", payout: "OKB", stage: "approving" }), /cancelled or replaced.*Nothing was sold/);
});

test("every wallet transaction flow waits through the replacement-aware receipt check", () => {
  const files = ["lib/trade.ts", "lib/creatorClaims.ts", "lib/earningsReads.ts", "lib/dividends.ts", "components/LaunchApp.tsx", "components/ReferralsPanel.tsx"];
  for (const file of files) {
    const src = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /waitForTransactionReceipt\(/, file + " waits for a receipt without the replacement check");
  }
  const launch = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(launch, /launchSentHash && isReplacedError\(err\)/);
});
