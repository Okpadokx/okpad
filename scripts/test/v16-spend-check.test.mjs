/**
 * V1.6 step-10 final spend check. The live run stopped before its net-spend
 * assertion, so the recorded report must carry a computed check, not a hardcoded pass.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  accountSpend,
  formatOkb,
  loadFixture,
} from "../v16/spend-accounting.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const REPORT = path.join(REPO, "docs/live-tests/xlayer-196-v1-6-step10.json");
const FIXTURE = path.join(REPO, "scripts/test/fixtures/v16-step10-spend.json");

test("step-10 report records a completed final spend check", () => {
  const report = JSON.parse(fs.readFileSync(REPORT, "utf8"));
  assert.notEqual(report.summary?.result, "ERROR", "report still shows ERROR for the missing final spend check");
  assert.ok(report.spendCheck, "report is missing spendCheck");
  assert.equal(report.spendCheck.method, "on-chain gasUsed * effectiveGasPrice plus value sent, reconciled to balance deltas");
  assert.equal(typeof report.spendCheck.netSpentWei, "string");
  assert.equal(typeof report.summary?.netSpentOkb, "string");
});

test("spend accounting recomputes the recorded net from fixture receipts", () => {
  const fixture = loadFixture(FIXTURE);
  const result = accountSpend(fixture);
  const report = JSON.parse(fs.readFileSync(REPORT, "utf8"));

  assert.equal(result.reconciled, true, result.reconcileErrors.join("; "));
  assert.equal(result.txCount, 104);
  assert.equal(result.wallets.deployer.txCount, 69);
  assert.equal(result.wallets.user.txCount, 30);
  assert.equal(result.wallets.keeper.txCount, 5);
  assert.equal(result.wallets.treasury.txCount, 0);

  assert.equal(result.wallets.deployer.gasWei, "538831689646269");
  assert.equal(result.wallets.user.gasWei, "873047383652367");
  assert.equal(result.wallets.keeper.gasWei, "22850641142532");
  assert.equal(result.totalGasWei, "1434729714441168");
  assert.equal(result.excludedFeeWei, "980902753731");
  assert.equal(result.netSpentWei, "31596436649576700");
  assert.equal(result.netSpentOkb, "0.0315964366495767");
  assert.equal(result.underBudget, true);
  assert.equal(result.result, "PASS");

  assert.equal(report.spendCheck.netSpentWei, result.netSpentWei);
  assert.equal(report.spendCheck.netSpentOkb, result.netSpentOkb);
  assert.equal(report.summary.netSpentOkb, result.netSpentOkb);
  assert.equal(report.summary.result, "PASS");
  assert.equal(report.spendCheck.result, "PASS");
});

test("spend check fails when net spend is not under the budget", () => {
  const fixture = loadFixture(FIXTURE);
  fixture.budgetWei = "1";
  const result = accountSpend(fixture);
  assert.equal(result.underBudget, false);
  assert.equal(result.result, "FAIL");
});

test("spend check fails when a wallet balance does not reconcile", () => {
  const fixture = loadFixture(FIXTURE);
  fixture.balances.end.user = "1";
  const result = accountSpend(fixture);
  assert.equal(result.reconciled, false);
  assert.equal(result.result, "FAIL");
  assert.ok(result.reconcileErrors.some((e) => e.includes("user implied other-in")));
});

test("spend check fails when an outgoing transaction is missing", () => {
  const fixture = loadFixture(FIXTURE);
  fixture.transactions = fixture.transactions.filter((tx) => tx.hash !== "0xe281800e00463b829b19fd933b21667fd4d39f2f18776d68b617a5cb8e247fe2");
  const result = accountSpend(fixture);
  assert.equal(result.reconciled, false);
  assert.equal(result.result, "FAIL");
});

test("formatOkb keeps integer wei precision", () => {
  assert.equal(formatOkb(31596436649576700n), "0.0315964366495767");
  assert.equal(formatOkb(0n), "0");
  assert.equal(formatOkb(10n ** 18n), "1");
});
