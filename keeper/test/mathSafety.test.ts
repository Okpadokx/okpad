import assert from "node:assert/strict";
import { test } from "node:test";
import { GasBudget, payoutCostWei } from "../src/gas.js";

test("settled gas is deducted from the available balance once", () => {
  const budget = new GasBudget({
    runGasBudget: 1000n, maxTxGas: 1000n, gasLimitBufferBps: 12000n,
    maxGasPriceWei: 10n, minKeeperBalanceWei: 100n,
  }, 10n, 1000n);
  budget.reserve(10n);
  budget.settle(10n, 8n, 10n);
  assert.equal(budget.used, 8n);
  assert.equal(budget.spentWei, 80n);
  assert.equal(budget.check(82n), null);
  assert.match(budget.check(83n)!, /balance/);
  budget.reserve(82n);
  budget.settle(82n, 80n, 10n);
  assert.equal(budget.spentWei, 880n);
  assert.equal(budget.check(2n), null);
});

test("payout planning validates batches and handles large counts without a loop", () => {
  assert.throws(() => payoutCostWei(1, 0, true, 1n), /batch/i);
  assert.throws(() => payoutCostWei(1, -1, true, 1n), /batch/i);
  assert.throws(() => payoutCostWei(1, 0.5, true, 1n), /batch/i);
  assert.throws(() => payoutCostWei(-1, 1, true, 1n), /holder/i);
  assert.deepEqual(payoutCostWei(0, 1, true, 1n), { txs: 0, gas: 0n, wei: 0n });
  const result = payoutCostWei(Number.MAX_SAFE_INTEGER, 1, true, 2n);
  assert.equal(result.txs, Number.MAX_SAFE_INTEGER);
  assert.equal(result.gas, BigInt(Number.MAX_SAFE_INTEGER) * 160_000n);
  assert.equal(result.wei, result.gas * 2n);
});
