import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { aggregateExploreTokens } from "../config.ts";
import { ALL_SUITES, V1_5_SUITE } from "../suites.ts";
import { TOP_TRADERS_EXCLUDED_TOKENS, TOP_TRADERS_EXCLUDED_WALLETS, TOP_TRADERS_SINCE, rankTopTraders } from "../topTraders.ts";

const OKP = "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000";
const OKP_META =
  '{"description":"launch & trade on x layer.","image":"https://example.com/i.png","twitter":"https://x.com/OKPadfamily","telegram":"","website":"https://okpad.family/"}';
const REAL = "0x1111111111111111111111111111111111111111";
const ALICE = "0xAAaA000000000000000000000000000000000001";
const BOB = "0xBBbB000000000000000000000000000000000002";
const CAROL = "0xCCcC000000000000000000000000000000000003";

const tokens = [
  { address: OKP, name: "OkPad", symbol: "OKP", metadataURI: OKP_META },
  { address: REAL, name: "Real Token", symbol: "REAL", metadataURI: '{"twitter":"https://x.com/realtoken"}' },
];

const before = TOP_TRADERS_SINCE - 60;
const after = TOP_TRADERS_SINCE + 60;

test("Top Traders reset: trades before the cutoff are not ranked", () => {
  const rows = rankTopTraders(
    [
      { token: REAL, trader: ALICE, okb: 5n, timestamp: before },
      { token: REAL, trader: BOB, okb: 3n, timestamp: TOP_TRADERS_SINCE - 1 },
    ],
    tokens,
  );
  assert.deepEqual(rows, []);
});

test("Top Traders: trades at or after the cutoff in normal tokens are ranked by volume", () => {
  const rows = rankTopTraders(
    [
      { token: REAL, trader: ALICE, okb: 5n, timestamp: before },
      { token: REAL, trader: BOB, okb: 2n, timestamp: TOP_TRADERS_SINCE },
      { token: REAL, trader: CAROL, okb: 4n, timestamp: after },
      { token: REAL, trader: BOB, okb: 3n, timestamp: after },
    ],
    tokens,
  );
  assert.deepEqual(rows, [
    { address: BOB.toLowerCase(), volume: 5n },
    { address: CAROL.toLowerCase(), volume: 4n },
  ]);
});

test("Top Traders: trades in impersonation tokens never count, even after the cutoff", () => {
  const rows = rankTopTraders(
    [
      { token: OKP, trader: ALICE, okb: 9n, timestamp: after },
      { token: OKP.toLowerCase(), trader: BOB, okb: 9n, timestamp: after },
      { token: REAL, trader: CAROL, okb: 1n, timestamp: after },
    ],
    tokens,
  );
  assert.deepEqual(rows, [{ address: CAROL.toLowerCase(), volume: 1n }]);

  // A later copycat detected by name, not by the recorded address, is excluded too.
  const copy = "0x3333333333333333333333333333333333333333";
  const rows2 = rankTopTraders(
    [{ token: copy, trader: ALICE, okb: 7n, timestamp: after }],
    [...tokens, { address: copy, name: "OK Pad", symbol: "OKPAD2", metadataURI: "" }],
  );
  assert.deepEqual(rows2, []);
});

test("Top Traders: a trade with no readable block time is left out", () => {
  const rows = rankTopTraders(
    [
      { token: REAL, trader: ALICE, okb: 5n },
      { token: REAL, trader: BOB, okb: 5n, timestamp: 0 },
    ],
    tokens,
  );
  assert.deepEqual(rows, []);
});

test("Top Traders reset does not change aggregate inputs: impersonation tokens stay in aggregates", () => {
  assert.deepEqual(
    aggregateExploreTokens(tokens).map((t) => t.address),
    [OKP, REAL],
  );
  const view = readFileSync(new URL("../../components/leaderboard/LeaderboardView.tsx", import.meta.url), "utf8");
  assert.match(view, /setTokens\(visibleExploreTokens\(state\.tokens\)\)/);
  assert.match(view, /trade\.timestamp >= TOP_TRADERS_SINCE/);
  assert.match(view, /TOP_TRADERS_EXCLUDED_WALLETS/);
});

test("Top Traders cutoff is the fixed reset time", () => {
  assert.equal(TOP_TRADERS_SINCE, 1798589800);
  assert.equal(new Date(TOP_TRADERS_SINCE * 1000).toISOString(), "2026-12-30T00:16:40.000Z");
});

test("Top Traders: the deployer and keeper wallets are never ranked, even after the cutoff", () => {
  const deployer = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A";
  const keeper = "0xCAFeE20bDAa14bF896edcecE97C63b22F0eCddEd";
  assert.ok(TOP_TRADERS_EXCLUDED_WALLETS.has(deployer.toLowerCase()));
  assert.ok(TOP_TRADERS_EXCLUDED_WALLETS.has(keeper.toLowerCase()));
  const rows = rankTopTraders(
    [
      { token: REAL, trader: deployer, okb: 50n, timestamp: after },
      { token: REAL, trader: keeper.toLowerCase(), okb: 40n, timestamp: after + 86400 },
      { token: REAL, trader: ALICE, okb: 1n, timestamp: after },
    ],
    tokens,
  );
  assert.deepEqual(rows, [{ address: ALICE.toLowerCase(), volume: 1n }]);
});

test("Top Traders: protocol contracts named as swap recipients are not ranked", () => {
  const protocol = [
    "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA", // SwapRouter02
    "0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D", // TaxRouter
    "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64", // LpLocker
  ];
  const rows = rankTopTraders(
    [
      ...protocol.map((trader) => ({ token: REAL, trader, okb: 3n, timestamp: after })),
      { token: REAL, trader: ALICE, okb: 1n, timestamp: after },
    ],
    tokens,
  );
  assert.deepEqual(rows, [{ address: ALICE.toLowerCase(), volume: 1n }]);
});

test("Top Traders: the contracts of every supported version are left out", () => {
  for (const suite of [...ALL_SUITES, V1_5_SUITE]) {
    for (const contract of [suite.factory, suite.feeRouter, suite.lpLocker, suite.taxRouter]) {
      assert.ok(TOP_TRADERS_EXCLUDED_WALLETS.has(contract.toLowerCase()), `${suite.label} ${contract}`);
    }
  }
});

test("Top Traders: trades in the V1.5 live test tokens Test A-D never count", () => {
  const testTokens = [
    "0xAcDCC4d2C682B4911F46526618006E9444BEe007",
    "0x9A8bf712CEb556c6C3ac65584fC2cd4d6b85026c",
    "0xF87C26940d4586Cb428b309Cad3889073f04Fd57",
    "0x312E716655f55c00b38C32d19Da0e68Dc368C527",
  ];
  for (const t of testTokens) assert.ok(TOP_TRADERS_EXCLUDED_TOKENS.has(t.toLowerCase()));
  const rows = rankTopTraders(
    testTokens.map((token) => ({ token, trader: BOB, okb: 2n, timestamp: after })),
    [...tokens, ...testTokens.map((address) => ({ address, name: "Test", symbol: "TST", metadataURI: "" }))],
  );
  assert.deepEqual(rows, []);
});
