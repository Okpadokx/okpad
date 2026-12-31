import test from "node:test";
import assert from "node:assert/strict";
import { buildCoinWarnings, launchedOnOkpad, okpadLaunchNote, taxValueToBps } from "../coinWarnings.ts";

const clean = {
  address: "0x1111111111111111111111111111111111111111",
  name: "River Stone",
  symbol: "RIVR",
  buyTaxBps: 0,
  sellTaxBps: 0,
  totalSupply: 1_000_000n,
  maxWallet: 1_000_000n,
  maxTx: 1_000_000n,
  creatorBalance: 10_000n,
  liquidityLocked: true,
  liquidityUnlockAt: 0,
  nowSeconds: 1_800_000_000,
};

test("a clean coin gets no warnings", () => {
  assert.deepEqual(buildCoinWarnings(clean), []);
});

test("tax at 5% is not a warning, tax above 5% is", () => {
  assert.equal(buildCoinWarnings({ ...clean, buyTaxBps: 500, sellTaxBps: 500 }).length, 0);
  const warnings = buildCoinWarnings({ ...clean, buyTaxBps: 600, sellTaxBps: 700 });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].text, /buy tax is 6%/);
  assert.match(warnings[0].text, /sell tax is 7%/);
});

test("a missing tax read is not treated as a tax", () => {
  const { buyTaxBps: _b, sellTaxBps: _s, ...rest } = clean;
  assert.deepEqual(buildCoinWarnings(rest), []);
});

test("max wallet and max trade limits warn only when they are below the supply", () => {
  assert.equal(buildCoinWarnings({ ...clean, maxWallet: 50_000n }).some((w) => w.kind === "max-wallet"), true);
  assert.equal(buildCoinWarnings({ ...clean, maxTx: 20_000n }).some((w) => w.kind === "max-tx"), true);
  assert.equal(buildCoinWarnings(clean).some((w) => w.kind === "max-wallet" || w.kind === "max-tx"), false);
});

test("a creator holding 5% or more is a large share", () => {
  assert.equal(buildCoinWarnings({ ...clean, creatorBalance: 49_000n }).length, 0);
  assert.match(buildCoinWarnings({ ...clean, creatorBalance: 200_000n })[0].text, /20%/);
});

test("unlocked liquidity and a lock that ends within 7 days both warn", () => {
  assert.match(buildCoinWarnings({ ...clean, liquidityLocked: false })[0].text, /not locked/);
  assert.match(
    buildCoinWarnings({ ...clean, liquidityUnlockAt: clean.nowSeconds + 2 * 24 * 60 * 60 })[0].text,
    /unlocks within 7 days/,
  );
  assert.equal(buildCoinWarnings({ ...clean, liquidityUnlockAt: clean.nowSeconds + 30 * 24 * 60 * 60 }).length, 0);
});

test("a well-known name is a copycat warning, using the existing matcher", () => {
  const warnings = buildCoinWarnings({ ...clean, name: "Bitcoin", symbol: "BTC" });
  assert.equal(warnings.some((w) => w.kind === "copycat"), true);
});

test("an OKPad look-alike name is a copycat warning", () => {
  const warnings = buildCoinWarnings({ ...clean, name: "OKPad", symbol: "PADX" });
  assert.equal(warnings.some((w) => w.kind === "copycat" && /OKPad/.test(w.text)), true);
});

test("a 0C0C address is noted and is not called safe", () => {
  assert.equal(launchedOnOkpad("0x1111111111111111111111111111111111110c0c"), true);
  assert.equal(okpadLaunchNote(clean.address), null);
  assert.match(okpadLaunchNote("0x1111111111111111111111111111111111110C0C") ?? "", /not proof/);
});

test("tax values read as percent or basis points", () => {
  assert.equal(taxValueToBps(6n), 600);
  assert.equal(taxValueToBps(600n), 600);
  assert.equal(taxValueToBps(5n), 500);
});
