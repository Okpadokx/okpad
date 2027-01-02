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

test("ProfileView uses batched readCreatorQuoteFees and reports the result before best-effort refreshes", () => {
  const src = readWeb("components/ProfileView.tsx");
  assert.ok(src.includes("readCreatorQuoteFees"));
  assert.ok(!src.includes('functionName: "creatorFeesQuote"'));
  const statusIdx = src.indexOf("claimResultNote(outcome, readFailed)");
  const refreshIdx = src.indexOf("await refreshClaimableQuotes(lastClaimBlock);", statusIdx);
  assert.ok(statusIdx > 0 && refreshIdx > statusIdx, "the claim result must be reported before best-effort refreshClaimableQuotes");
});

test("Earn tab warns when quote reads fail and BurnView describes automatic buybacks without executor/poke controls", () => {
  // Page text lives in messages/en.ts since the site text moved into message files.
  const src = readWeb("components/earn/EarnView.tsx") + readWeb("components/burn/BurnView.tsx") + readWeb("components/LaunchApp.tsx") + readWeb("messages/en.ts");
  assert.ok(src.includes("readCreatorQuoteFees"));
  assert.ok(src.includes("Some quote-token fee balances could not be read. Try claiming again in a moment."));
  assert.ok(!src.includes("buybackExecutor"));
  assert.ok(!src.includes("executeBuybackAndBurn"));
  assert.ok(!src.includes("Execute Buyback & Burn"));
  assert.ok(src.includes("automatically buy back and burn"));
});

test("multi-hop sell to OKB unwraps WOKB to native OKB via multicall + unwrapWETH9", () => {
  const tradeSrc = readWeb("lib/trade.ts");
  const hopIdx = tradeSrc.indexOf("if (useHop) {");
  const sellHopIdx = tradeSrc.indexOf("if (useHop) {", hopIdx + 10);
  assert.ok(sellHopIdx > hopIdx, "expected separate buy and sell useHop branches");
  const sellHopBranch = tradeSrc.slice(sellHopIdx, sellHopIdx + 1200);
  assert.match(sellHopBranch, /\[\[swap, unwrap\(\)\]\]/);
  assert.ok(sellHopBranch.includes('functionName: "exactInput"'));
  assert.ok(sellHopBranch.includes("recipient: ADDRESS_THIS"));
  assert.match(tradeSrc, /const unwrap = .*functionName: "unwrapWETH9", args: \[minOut, account\]/);
  assert.ok(sellHopBranch.includes('functionName: "multicall"'));
});

test("ProfileView pins post-claim quote refresh to lastClaimBlock and labels quote-paired Creator Fees rows cleanly", () => {
  const profileSrc = readWeb("components/ProfileView.tsx");
  assert.ok(profileSrc.includes("await refreshClaimableQuotes(lastClaimBlock);"));
  assert.ok(readWeb("components/profile/FeeTokens.tsx").includes('quoteKind(token.quote) !== "okb"'));
  const rpcSrc = readWeb("lib/rpc.ts");
  assert.ok(rpcSrc.includes("blockNumber?: bigint"));
});
