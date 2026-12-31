import test from "node:test";
import assert from "node:assert/strict";
test("deliberate production-gate failure", () => {
  assert.equal(1, 0);
});
