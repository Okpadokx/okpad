import assert from "node:assert/strict";
import test from "node:test";
import {
  CHAIN_ID,
  KEEPER_RESERVE_WEI,
  KEEPER_TX_MAX_AGE_SEC,
  PLATFORM_TREASURY,
  evaluateFeeRouter,
  evaluateKeeperBalance,
  evaluateKeeperTx,
  evaluateMetrics,
  evaluateRpc,
  evaluateSearch,
  evaluateSite,
  evaluateSiteStatus,
  evaluateSnapshot,
  formatReport,
  planIssueSync,
  summarize,
} from "../launch-monitor.mjs";

const html = `<!DOCTYPE html><html><head><title>OKPad</title></head><body>${"x".repeat(200)}</body></html>`;

test("site: loads when HTML mentions OKPad", () => {
  assert.equal(evaluateSite(200, "text/html; charset=utf-8", html).ok, true);
  assert.equal(evaluateSite(503, "text/html", html).ok, false);
  assert.equal(evaluateSite(200, "application/json", html).ok, false);
  assert.equal(evaluateSite(200, "text/html", "<html>short</html>").ok, false);
});

test("snapshot: requires chain 196, tokens array, and feeRouter", () => {
  const good = {
    chainId: CHAIN_ID,
    chainKey: "mainnet",
    deployed: true,
    tokens: [],
    feeRouter: { platformTreasury: PLATFORM_TREASURY },
  };
  assert.equal(evaluateSnapshot(200, good).ok, true);
  assert.equal(evaluateSnapshot(200, { ...good, tokens: null }).ok, false);
  assert.equal(evaluateSnapshot(200, { ...good, chainId: 1 }).ok, false);
  assert.equal(evaluateSnapshot(502, good).ok, false);
});

test("site-status, metrics, and search need sane JSON", () => {
  assert.equal(
    evaluateSiteStatus(200, { notice: "", pauseLaunch: false, pauseBuy: false, known: true }).ok,
    true,
  );
  assert.equal(evaluateSiteStatus(200, { notice: "" }).ok, false);
  assert.equal(
    evaluateMetrics(200, { updatedAt: "2026-12-31T09:00:00.000Z", totals: { launches: 1, trades: 2 } }).ok,
    true,
  );
  assert.equal(evaluateMetrics(200, { totals: { launches: 1, trades: 2 } }).ok, false);
  assert.equal(evaluateSearch(200, { tokens: [] }).ok, true);
  assert.equal(evaluateSearch(200, { tokens: null }).ok, false);
});

test("RPC: chain 196 and a plausible block pass", () => {
  assert.equal(evaluateRpc("https://rpc.xlayer.tech", "0xc4", "0x4c3c59e").ok, true);
  assert.equal(evaluateRpc("https://rpc.xlayer.tech", "0xc4", "0x4c3c59e").name, "rpc.xlayer.tech");
  assert.equal(evaluateRpc("https://rpc.xlayer.tech", "0x1", "0x4c3c59e").ok, false);
  assert.equal(evaluateRpc("https://xlayerrpc.okx.com", "0xc4", "0x1").ok, false);
});

test("FeeRouter: bytecode, owner, and treasury must answer", () => {
  const owner = "0x" + "0".repeat(24) + "448311052223c8b090e9f5d0d5e33881f3ae97af";
  const treasury = "0x" + "0".repeat(24) + PLATFORM_TREASURY.slice(2).toLowerCase();
  assert.equal(evaluateFeeRouter("0x6080", owner, treasury).ok, true);
  assert.equal(evaluateFeeRouter("0x", owner, treasury).ok, false);
  assert.equal(evaluateFeeRouter("0x6080", "0x", treasury).ok, false);
  const other = "0x" + "0".repeat(24) + "11".repeat(20);
  assert.equal(evaluateFeeRouter("0x6080", owner, other).ok, false);
});

test("keeper balance: below reserve fails, high balance never fails", () => {
  assert.equal(evaluateKeeperBalance(KEEPER_RESERVE_WEI - 1n).ok, false);
  assert.equal(evaluateKeeperBalance(KEEPER_RESERVE_WEI).ok, true);
  assert.equal(evaluateKeeperBalance(KEEPER_RESERVE_WEI + 1n).ok, true);
  assert.equal(evaluateKeeperBalance(10n ** 20n).ok, true);
  assert.equal(evaluateKeeperBalance(10n ** 24n).ok, true);
});

test("keeper tx: nonce 0 or a stale tx fails, a recent tx passes", () => {
  const now = 1_800_000_000;
  assert.equal(evaluateKeeperTx({ nonce: 0, lastTxAt: now, nowSec: now }).ok, false);
  assert.equal(evaluateKeeperTx({ nonce: 5, lastTxAt: now - 60, nowSec: now }).ok, true);
  assert.equal(
    evaluateKeeperTx({ nonce: 5, lastTxAt: now - KEEPER_TX_MAX_AGE_SEC - 1, nowSec: now }).ok,
    false,
  );
});

test("issue sync: one open issue, reopen on return, close on recovery, no duplicates", () => {
  const fail = summarize([{ name: "site", ok: false, detail: "down" }]);
  const ok = summarize([{ name: "site", ok: true, detail: "up" }]);
  const open = { number: 7, state: "open", labels: [{ name: "monitor" }] };
  const extra = { number: 9, state: "open", labels: ["monitor"] };
  const closed = { number: 4, state: "closed", labels: [{ name: "monitor" }] };

  assert.deepEqual(planIssueSync(fail, []), { action: "create", extras: [] });
  assert.deepEqual(planIssueSync(fail, [open]), { action: "update", number: 7, extras: [] });
  assert.deepEqual(planIssueSync(fail, [open, extra]), { action: "update", number: 7, extras: [9] });
  assert.deepEqual(planIssueSync(fail, [closed]), { action: "reopen", number: 4, extras: [] });
  assert.deepEqual(planIssueSync(ok, [open, extra]), { action: "close", numbers: [7, 9], extras: [] });
  assert.deepEqual(planIssueSync(ok, [closed]), { action: "none", numbers: [], extras: [] });
  assert.deepEqual(planIssueSync(ok, []), { action: "none", numbers: [], extras: [] });
});

test("report lists every check", () => {
  const result = summarize([
    { name: "site", ok: true, detail: "HTTP 200" },
    { name: "keeper.balance", ok: true, detail: "high" },
  ]);
  assert.equal(result.ok, true);
  assert.match(formatReport(result), /PASS  site/);
});
