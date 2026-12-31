import assert from "node:assert/strict";
import { test } from "node:test";
import { usdToSmallestUnit } from "../src/thresholds.js";

test("USD thresholds preserve fractions below one billionth of a token", () => {
  assert.equal(usdToSmallestUnit(0.15, 100_000_000, 18), 1_500_000_000n);
  assert.equal(usdToSmallestUnit(0.15, 1_000_000_000, 18), 150_000_000n);
  assert.equal(usdToSmallestUnit(0.1, 0.3, 18), 333_333_333_333_333_333n);
  assert.equal(usdToSmallestUnit(1e300, 1e-300, 6), 10n ** 606n);
  assert.equal(usdToSmallestUnit(0, 1, 18), 0n);
  assert.equal(usdToSmallestUnit(1, 0, 18), 0n);
  assert.equal(usdToSmallestUnit(1, 1e30, 6), 1n);
  assert.throws(() => usdToSmallestUnit(1, 1, -1), /decimals/);
  assert.throws(() => usdToSmallestUnit(1, 1, 1.5), /decimals/);
});
