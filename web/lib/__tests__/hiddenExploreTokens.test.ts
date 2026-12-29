import assert from "node:assert/strict";
import test from "node:test";
import {
  HIDDEN_EXPLORE_TOKENS,
  defaultPublicTradeToken,
  isHiddenExploreToken,
  publicPendingBuybackOkb,
  visibleExploreTape,
  visibleExploreTokens,
} from "../config.ts";

const V11TEST = "0x744fa9a12b62393af0557af5cc71821b78cd066a";
const V11DIV = "0x10393de19f9964a47c320ec6a208574e43611603";
const NORMAL = "0x1111111111111111111111111111111111111111";

test("HIDDEN_EXPLORE_TOKENS lists exactly the two internal pre-launch verification tokens", () => {
  assert.equal(HIDDEN_EXPLORE_TOKENS.size, 2);
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V11TEST));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V11DIV));
});

test("isHiddenExploreToken matches V11TEST and V11DIV case-insensitively", () => {
  for (const address of [V11TEST, V11DIV]) {
    assert.equal(isHiddenExploreToken(address), true);
    assert.equal(isHiddenExploreToken(address.toUpperCase().replace("0X", "0x")), true);
    assert.equal(isHiddenExploreToken("0x" + address.slice(2).toUpperCase()), true);
  }
  assert.equal(isHiddenExploreToken("0x744FA9A12B62393AF0557AF5CC71821B78CD066A"), true);
  assert.equal(isHiddenExploreToken("0x10393DE19F9964A47C320EC6A208574E43611603"), true);
});

test("isHiddenExploreToken lets normal tokens and empty values through", () => {
  assert.equal(isHiddenExploreToken(NORMAL), false);
  assert.equal(isHiddenExploreToken(""), false);
  assert.equal(isHiddenExploreToken(null), false);
  assert.equal(isHiddenExploreToken(undefined), false);
});

test("visibleExploreTokens removes the hidden tokens and keeps normal tokens in order", () => {
  const rows = [
    { address: "0x744FA9A12B62393AF0557AF5CC71821B78CD066A", symbol: "V11TEST" },
    { address: NORMAL, symbol: "REAL" },
    { address: "0x10393DE19F9964A47C320EC6A208574E43611603", symbol: "V11DIV" },
    { address: "0x2222222222222222222222222222222222222222", symbol: "REAL2" },
  ];
  assert.deepEqual(
    visibleExploreTokens(rows).map((row) => row.symbol),
    ["REAL", "REAL2"],
  );
  assert.deepEqual(visibleExploreTokens(rows.slice(0, 1).concat(rows.slice(2, 3))), []);
  assert.equal(rows.length, 4, "input array is not mutated");
});

const tapeRows = [
  { token: "0x744FA9A12B62393AF0557AF5CC71821B78CD066A", kind: "buy" },
  { token: NORMAL, kind: "sell" },
  { token: "0x10393dE19F9964a47C320EC6A208574e43611603", kind: "buy" },
];

test("visibleExploreTape drops trades on the hidden verification tokens", () => {
  assert.deepEqual(visibleExploreTape(tapeRows).map((row) => row.token), [NORMAL]);
  assert.deepEqual(visibleExploreTape(tapeRows.slice(0, 1).concat(tapeRows.slice(2))), []);
  assert.equal(tapeRows.length, 3, "input array is not mutated");
});

test("defaultPublicTradeToken never defaults to a hidden verification token", () => {
  const rows = [
    { address: "0x744fa9A12B62393Af0557af5CC71821B78Cd066a", symbol: "V11TEST" },
    { address: "0x10393dE19F9964a47C320EC6A208574e43611603", symbol: "V11DIV" },
  ];
  assert.equal(defaultPublicTradeToken(rows, rows[0].address), null);
  assert.equal(defaultPublicTradeToken(rows, null), null);
  const withPublic = [...rows, { address: NORMAL, symbol: "REAL" }, { address: "0x2222222222222222222222222222222222222222", symbol: "REAL2" }];
  assert.equal(defaultPublicTradeToken(withPublic, rows[1].address)?.symbol, "REAL");
  assert.equal(defaultPublicTradeToken(withPublic, null)?.symbol, "REAL");
  assert.equal(defaultPublicTradeToken(withPublic, "0x2222222222222222222222222222222222222222")?.symbol, "REAL2");
  assert.equal(defaultPublicTradeToken(withPublic, NORMAL.toUpperCase().replace("0X", "0x"))?.symbol, "REAL");
  assert.equal(defaultPublicTradeToken([], null), null);
});

test("publicPendingBuybackOkb is exactly 0 while only hidden verification tokens exist", () => {
  const hiddenOnly = [
    { address: "0x744fa9A12B62393Af0557af5CC71821B78Cd066a" },
    { address: "0x10393dE19F9964a47C320EC6A208574e43611603" },
  ];
  assert.equal(publicPendingBuybackOkb(57151963427948n, hiddenOnly), 0n);
  assert.equal(publicPendingBuybackOkb(57151963427948n, []), 0n);
  assert.equal(publicPendingBuybackOkb(null, hiddenOnly), 0n);
});

test("publicPendingBuybackOkb returns the on-chain balance once a public token exists", () => {
  const mixed = [{ address: V11TEST }, { address: NORMAL }];
  assert.equal(publicPendingBuybackOkb(57151963427948n, mixed), 57151963427948n);
  assert.equal(publicPendingBuybackOkb(undefined, mixed), 0n);
});
