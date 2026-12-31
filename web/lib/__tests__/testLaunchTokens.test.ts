import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateExploreTokens,
  isHiddenFromPublicLists,
  isTestLaunchToken,
  visibleExploreTape,
  visibleExploreTokens,
} from "../config.ts";

const OKTEST = "0x0000000000000000000000000000000000000c0c";
const SMOKE = "0x1111111111111111111111111111111111110c0c";
const REAL = "0x2222222222222222222222222222222222222222";

const rows = [
  { address: OKTEST, name: "OKPad Test", symbol: "OKTEST" },
  { address: SMOKE, name: "Smoke 12345", symbol: "S12345" },
  { address: REAL, name: "Night Market", symbol: "NIGHT" },
];

test("test launches are recognised by name or OKTEST ticker", () => {
  assert.equal(isTestLaunchToken(rows[0]), true);
  assert.equal(isTestLaunchToken(rows[1]), true);
  assert.equal(isTestLaunchToken({ address: REAL, name: "Smokehouse", symbol: "SMOKE" }), false);
  assert.equal(isTestLaunchToken(rows[2]), false);
  assert.equal(isTestLaunchToken(OKTEST), false);
});

test("test launches stay out of public lists and tapes", () => {
  assert.equal(isHiddenFromPublicLists(rows[0]), true);
  assert.equal(isHiddenFromPublicLists(rows[1]), true);
  assert.deepEqual(visibleExploreTokens(rows).map((t) => t.address), [REAL]);
  const tape = [{ token: OKTEST }, { token: SMOKE }, { token: REAL }];
  assert.deepEqual(visibleExploreTape(tape, rows).map((t) => t.token), [REAL]);
});

test("test launches still count toward aggregate stats", () => {
  assert.equal(aggregateExploreTokens(rows).length, 3);
});
