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

const V12TEST = "0xe18e7d6b3f0b981dc5640f6171a7f51915199320";
const V12DIV = "0x3cb07ddfd7356b0bd32341f3d44b5a3a43ef54c8";
const V13STD = "0x345a50c1178ccc90a9f484f56b153f0651c5b0d0";
const V13DIV = "0x76e11840be7d1afa94e8cf9a11f868402e989cab";
const V14STD = "0x43d04e777669482c51401bf3305a585f4839e4a0";
const V14TSTD = "0xfaed1318beda95c48cb07b64d9c3bb84dec51777";
const V14TDIV = "0xc79b8adb41873935cf4bd37edef933c6e32b437e";
const V14TTAX = "0x3e548e0dad82fb54a339095b9bc0600cbba0a550";
const NORMAL = "0x1111111111111111111111111111111111111111";

test("HIDDEN_EXPLORE_TOKENS lists the internal pre-launch verification tokens", () => {
  assert.equal(HIDDEN_EXPLORE_TOKENS.size, 8);
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V13STD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V13DIV));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14STD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TSTD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TDIV));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TTAX));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V12TEST));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V12DIV));
});

test("isHiddenExploreToken matches the V1.2 and V1.3 verification tokens case-insensitively", () => {
  for (const address of [V12TEST, V12DIV, V13STD, V13DIV]) {
    assert.equal(isHiddenExploreToken(address), true);
    assert.equal(isHiddenExploreToken(address.toUpperCase().replace("0X", "0x")), true);
    assert.equal(isHiddenExploreToken("0x" + address.slice(2).toUpperCase()), true);
  }
  assert.equal(isHiddenExploreToken("0xE18e7D6b3f0B981Dc5640f6171a7f51915199320"), true);
  assert.equal(isHiddenExploreToken("0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8"), true);
  assert.equal(isHiddenExploreToken("0x345a50c1178CCc90A9F484f56B153f0651C5B0D0"), true);
  assert.equal(isHiddenExploreToken("0x76E11840bE7d1aFA94e8cf9A11F868402e989CaB"), true);
});

test("isHiddenExploreToken lets normal tokens and empty values through", () => {
  assert.equal(isHiddenExploreToken(NORMAL), false);
  assert.equal(isHiddenExploreToken(""), false);
  assert.equal(isHiddenExploreToken(null), false);
  assert.equal(isHiddenExploreToken(undefined), false);
});

test("visibleExploreTokens removes the hidden tokens and keeps normal tokens in order", () => {
  const rows = [
    { address: "0xE18e7D6b3f0B981Dc5640f6171a7f51915199320", symbol: "V12TEST" },
    { address: NORMAL, symbol: "REAL" },
    { address: "0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8", symbol: "V12DIV" },
    { address: "0x345a50c1178CCc90A9F484f56B153f0651C5B0D0", symbol: "V13STD" },
    { address: "0x76E11840bE7d1aFA94e8cf9A11F868402e989CaB", symbol: "V13DIV" },
    { address: "0x2222222222222222222222222222222222222222", symbol: "REAL2" },
  ];
  assert.deepEqual(
    visibleExploreTokens(rows).map((row) => row.symbol),
    ["REAL", "REAL2"],
  );
  assert.deepEqual(visibleExploreTokens(rows.slice(0, 1).concat(rows.slice(2, 3))), []);
  assert.equal(rows.length, 6, "input array is not mutated");
});

const tapeRows = [
  { token: "0xE18e7D6b3f0B981Dc5640f6171a7f51915199320", kind: "buy" },
  { token: NORMAL, kind: "sell" },
  { token: "0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8", kind: "buy" },
];

test("visibleExploreTape drops trades on the hidden verification tokens", () => {
  assert.deepEqual(visibleExploreTape(tapeRows).map((row) => row.token), [NORMAL]);
  assert.deepEqual(visibleExploreTape(tapeRows.slice(0, 1).concat(tapeRows.slice(2))), []);
  assert.equal(tapeRows.length, 3, "input array is not mutated");
});

test("defaultPublicTradeToken never defaults to a hidden verification token", () => {
  const rows = [
    { address: "0xE18e7D6b3f0B981Dc5640f6171a7f51915199320", symbol: "V12TEST" },
    { address: "0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8", symbol: "V12DIV" },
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
    { address: "0xE18e7D6b3f0B981Dc5640f6171a7f51915199320" },
    { address: "0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8" },
  ];
  assert.equal(publicPendingBuybackOkb(57151963427948n, hiddenOnly), 0n);
  assert.equal(publicPendingBuybackOkb(57151963427948n, []), 0n);
  assert.equal(publicPendingBuybackOkb(null, hiddenOnly), 0n);
});

test("publicPendingBuybackOkb returns the on-chain balance once a public token exists", () => {
  const mixed = [{ address: V12TEST }, { address: NORMAL }];
  assert.equal(publicPendingBuybackOkb(57151963427948n, mixed), 57151963427948n);
  assert.equal(publicPendingBuybackOkb(undefined, mixed), 0n);
});

test("getTokenSnapshot never serves an internal verification token on its own token page or API", async () => {
  const { readFileSync } = await import("node:fs");
  const cache = readFileSync(new URL("../snapshotCache.ts", import.meta.url), "utf8");
  const fn = cache.slice(cache.indexOf("export async function getTokenSnapshot"));
  assert.match(fn, /isHiddenExploreToken\(address\)\s*\?\s*null/);
  const view = readFileSync(new URL("../../components/TokenView.tsx", import.meta.url), "utf8");
  assert.match(view, /found = isHiddenExploreToken\(rawAddress\)\s*\?\s*null/);
  for (const address of [V12TEST, V12DIV, V13STD, V13DIV, V14STD, V14TSTD, V14TDIV, V14TTAX]) {
    assert.equal(isHiddenExploreToken(address), true);
  }
});
