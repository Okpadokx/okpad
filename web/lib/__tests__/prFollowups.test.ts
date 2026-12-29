import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { feeRouterAbi } from "../abi.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..", "..");

function readWeb(rel: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
}

test("web feeRouterAbi omits removed buybackExecutor and executeBuybackAndBurn", () => {
  const names: string[] = feeRouterAbi.filter((e) => e.type === "function").map((e) => e.name);
  assert.ok(!names.includes("buybackExecutor"));
  assert.ok(!names.includes("executeBuybackAndBurn"));
});

test("readCreatorQuoteFees batches non-OKB quote reads into one multicall", () => {
  const rpcSrc = readWeb("lib/rpc.ts");
  assert.ok(rpcSrc.includes("export async function readCreatorQuoteFees"));
  assert.ok(rpcSrc.includes("creatorQuoteFeesInflight"));
  assert.ok(!rpcSrc.includes("buybackExecutor"));
});

test("ReferralsPanel uses waitForSuccessfulReceipt instead of raw waitForTransactionReceipt", () => {
  const src = readWeb("components/ReferralsPanel.tsx");
  assert.ok(src.includes("waitForSuccessfulReceipt"));
  assert.ok(!src.includes("waitForTransactionReceipt("));
});

test("ProfileView uses batched readCreatorQuoteFees and sets status before best-effort refreshes", () => {
  const src = readWeb("components/ProfileView.tsx");
  assert.ok(src.includes("readCreatorQuoteFees"));
  assert.ok(!src.includes('functionName: "creatorFeesQuote"'));
  const statusIdx = src.indexOf("setStatus(\n        quoteReadFailed");
  const refreshIdx = src.indexOf("await refreshClaimableQuotes();", statusIdx);
  assert.ok(statusIdx > 0 && refreshIdx > statusIdx, "setStatus must run before best-effort refreshClaimableQuotes");
});

test("Earn tab warns when quote reads fail and BurnView describes automatic buybacks without executor/poke controls", () => {
  const src = readWeb("components/LaunchApp.tsx");
  assert.ok(src.includes("readCreatorQuoteFees"));
  assert.ok(src.includes("Some quote-token fee balances could not be read. Try claiming again in a moment."));
  assert.ok(!src.includes("buybackExecutor"));
  assert.ok(!src.includes("executeBuybackAndBurn"));
  assert.ok(!src.includes("Execute Buyback & Burn"));
  assert.ok(src.includes("automatically buy back and burn"));
});
