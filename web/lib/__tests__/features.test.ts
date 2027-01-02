import assert from "node:assert/strict";
import test from "node:test";
import { isFeatureEnabled } from "../features.ts";

test("features require an explicit true opt-in", () => {
  for (const value of [undefined, "", "false", "1", "TRUE", " true "]) {
    assert.equal(isFeatureEnabled(value), false);
  }
  assert.equal(isFeatureEnabled("true"), true);
});
