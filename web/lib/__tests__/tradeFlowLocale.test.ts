import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { en } from "../../messages/en.ts";
import { zhCN } from "../../messages/zh-CN.ts";

test("trade flow count and relative times have Chinese templates", () => {
  for (const key of ["theLastTrades", "sAgo", "mAgo", "hAgo", "dAgo"] as const) {
    assert.match(en.runtime[key], /\{v0\}/);
    assert.match(zhCN.runtime[key], /\{v0\}/);
    assert.match(zhCN.runtime[key], /[\u4e00-\u9fff]/);
  }
  assert.match(zhCN.token_TradeFlowBar.theLastTrade, /[\u4e00-\u9fff]/);
});

test("trade flow translates the count and time before rendering the heading", () => {
  const source = readFileSync(new URL("../../components/token/TradeFlowBar.tsx", import.meta.url), "utf8");
  assert.match(source, /tx\(`The last \$\{trades\.length\} trades`\)/);
  assert.match(source, /tx\(formatRelativeTime\(oldest\)\)/);
  assert.match(source, /tx\(`, since /);
});
