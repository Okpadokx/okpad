import assert from "node:assert/strict";
import test from "node:test";
import {
  HIDDEN_EXPLORE_TOKENS,
  defaultPublicTradeToken,
  isHiddenExploreToken,
  mergeCollectTokens,
  publicLaunchSnapshot,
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
const NORMAL2 = "0x2222222222222222222222222222222222222222";
const HIDDEN = [V12TEST, V12DIV, V13STD, V13DIV, V14STD, V14TSTD, V14TDIV, V14TTAX];

test("HIDDEN_EXPLORE_TOKENS lists the internal pre-launch verification tokens", () => {
  assert.equal(HIDDEN_EXPLORE_TOKENS.size, 19);
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V13STD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V13DIV));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14STD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TSTD));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TDIV));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V14TTAX));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V12TEST));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has(V12DIV));
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0xf23b54765beb6cf53ce9d58d7e2a4e3e0eb0d723")); // V15USD
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0x1c3bc7a3557321b1a1b154ac811610e21cb86be1")); // V15DIV
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0x9b3a9c20c583b1f050088fa073cbb634a507badc")); // V15TAX
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0xacdcc4d2c682b4911f46526618006e9444bee007")); // TSTA
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0x9a8bf712ceb556c6c3ac65584fc2cd4d6b85026c")); // TSTB
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0xf87c26940d4586cb428b309cad3889073f04fd57")); // TSTC
  assert.ok(HIDDEN_EXPLORE_TOKENS.has("0x312e716655f55c00b38c32d19da0e68dc368c527")); // TSTD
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

function snapshotToken(address: string, symbol: string) {
  return { address, symbol, name: symbol + " token", pool: "0x3333333333333333333333333333333333333333" };
}

function fixtureSnapshot(tokens: ReturnType<typeof snapshotToken>[]) {
  return {
    chainKey: "mainnet",
    deployed: true,
    launchFee: "10000000000000000",
    blockNumber: "79800000",
    chainId: 196,
    feeRouter: {
      mainToken: "0x0000000000000000000000000000000000000000",
      mainTokenLocked: false,
      platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A",
        pendingBuybackOKB: "219999999999998",
      totalFeesCollected: "1099999999999998",
      totalCreatorFeesAccrued: "770000000000002",
      totalTreasuryFeesAccrued: "109999999999998",
      totalOkbSpentOnBuybacks: "0",
      totalMainTokenBurned: "0",
      treasuryFees: "109999999999998",
      mainTokenSupply: "0",
    },
    tokens,
    quoteUsdPrices: { OKB: "150" },
  };
}

test("publicLaunchSnapshot drops every hidden verification token and keeps normal tokens in order", () => {
  const input = fixtureSnapshot([
    snapshotToken(V14STD, "V14STD"),
    snapshotToken(NORMAL, "REAL"),
    snapshotToken(V13STD.toUpperCase().replace("0X", "0x"), "V13STD"),
    snapshotToken(V12TEST, "V12TEST"),
    snapshotToken(NORMAL2, "REAL2"),
    snapshotToken(V13DIV, "V13DIV"),
    snapshotToken(V12DIV, "V12DIV"),
  ]);
  const out = publicLaunchSnapshot(input);
  assert.deepEqual(out.tokens.map((token: { symbol: string }) => token.symbol), ["REAL", "REAL2"]);
  const json = JSON.stringify(out).toLowerCase();
  for (const hidden of HIDDEN) assert.equal(json.includes(hidden), false, hidden + " leaked into the public snapshot");
  assert.equal(input.tokens.length, 7, "input snapshot is not mutated");
});

test("publicLaunchSnapshot leaves protocol fee and buyback totals unchanged", () => {
  const input = fixtureSnapshot([snapshotToken(V14STD, "V14STD"), snapshotToken(NORMAL, "REAL")]);
  const out = publicLaunchSnapshot(input);
  assert.deepEqual(out.feeRouter, input.feeRouter);
  assert.equal(out.launchFee, input.launchFee);
  assert.equal(out.deployed, input.deployed);
  assert.equal(out.blockNumber, input.blockNumber);
  assert.deepEqual(out.quoteUsdPrices, input.quoteUsdPrices);
  // Buyback display rule gives the same answer before and after public filtering.
  assert.equal(
    publicPendingBuybackOkb(BigInt(out.feeRouter!.pendingBuybackOKB), out.tokens),
    publicPendingBuybackOkb(BigInt(input.feeRouter!.pendingBuybackOKB), input.tokens),
  );
  const hiddenOnly = fixtureSnapshot(HIDDEN.map((address) => snapshotToken(address, "HIDDEN")));
  const hiddenOut = publicLaunchSnapshot(hiddenOnly);
  assert.deepEqual(hiddenOut.tokens, []);
  assert.equal(publicPendingBuybackOkb(BigInt(hiddenOut.feeRouter!.pendingBuybackOKB), hiddenOut.tokens), 0n);
});

test("publicLaunchSnapshot returns a snapshot with only normal tokens unchanged", () => {
  const input = fixtureSnapshot([snapshotToken(NORMAL, "REAL"), snapshotToken(NORMAL2, "REAL2")]);
  const out = publicLaunchSnapshot(input);
  assert.equal(out, input);
  assert.deepEqual(out.tokens.map((token: { address: string }) => token.address), [NORMAL, NORMAL2]);
});

test("mergeCollectTokens keeps every loaded token when the chain read is empty or partial", () => {
  const loaded = [{ address: NORMAL }, { address: NORMAL2 }];
  // Chain read returned nothing without throwing: loaded tokens must survive.
  assert.deepEqual(mergeCollectTokens(loaded, []).map((t) => t.address), [NORMAL, NORMAL2]);
  // Chain read returned only part of the list: the missing loaded token must survive.
  assert.deepEqual(
    mergeCollectTokens(loaded, [{ address: NORMAL2 }]).map((t) => t.address),
    [NORMAL, NORMAL2],
  );
});

test("mergeCollectTokens adds hidden verification tokens from the full chain list without duplicates", () => {
  const loaded = [{ address: NORMAL }];
  const chain = [{ address: NORMAL.toUpperCase().replace("0X", "0x") }, { address: V14TSTD }, { address: V14TDIV }, { address: V14TTAX }];
  const merged = mergeCollectTokens(loaded, chain).map((t) => t.address);
  assert.deepEqual(merged, [NORMAL, V14TSTD, V14TDIV, V14TTAX]);
  // A wallet whose only tokens are hidden still gets them as collect targets.
  assert.deepEqual(mergeCollectTokens([], [{ address: V14STD }]).map((t) => t.address), [V14STD]);
});

test("publicLaunchSnapshot drops the three V1.4 live E2E verification tokens", () => {
  const input = fixtureSnapshot([
    snapshotToken(V14TSTD, "V14TSTD"),
    snapshotToken(NORMAL, "REAL"),
    snapshotToken(V14TDIV, "V14TDIV"),
    snapshotToken(V14TTAX, "V14TTAX"),
  ]);
  const out = publicLaunchSnapshot(input);
  assert.deepEqual(out.tokens.map((token: { symbol: string }) => token.symbol), ["REAL"]);
  for (const address of [V14TSTD, V14TDIV, V14TTAX]) assert.equal(isHiddenExploreToken(address.toUpperCase().replace("0X", "0x")), true);
});
