import assert from "node:assert/strict";
import { test } from "node:test";
import { allocate, chunk } from "../src/allocate.js";

test("batch sizes reject non-integers and non-finite values", () => {
  for (const size of [0, -1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => chunk([1, 2], size), RangeError);
  }
  assert.deepEqual(chunk([], 1), []);
  assert.deepEqual(chunk([1, 2, 3], 2), [[1, 2], [3]]);
  assert.deepEqual(chunk([1, 2], Number.MAX_SAFE_INTEGER), [[1, 2]]);
});

test("large allocations conserve available units and carry rounding dust", () => {
  const holders = [
    { address: "0x1111111111111111111111111111111111111111" as const, balance: 1n },
    { address: "0x2222222222222222222222222222222222222222" as const, balance: 2n },
  ];
  const available = 10n ** 60n;
  const result = allocate(holders, available, 1n);
  assert.equal(result.paid + result.carry, available);
  assert.equal(result.carry, 1n);
  assert.equal(allocate([], available, 1n).carry, available);
  assert.deepEqual(allocate(holders, 0n, 1n).payouts, []);
});
