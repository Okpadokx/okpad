import assert from "node:assert/strict";
import { test } from "node:test";
import { feeGrowthInside, tokenToQuote } from "../src/lpfees.js";

test("LP fee math handles both directions and fee growth wraparound", () => {
  const q96 = 1n << 96n;
  assert.equal(tokenToQuote(9n, q96 * 2n, true), 36n);
  assert.equal(tokenToQuote(9n, q96 * 2n, false), 2n);
  assert.equal(tokenToQuote(0n, 0n, false), 0n);
  assert.equal(tokenToQuote(1n, 0n, false), 0n);
  assert.equal(feeGrowthInside(0, -1, 1, 3n, 5n, 0n), (1n << 256n) - 2n);
});
