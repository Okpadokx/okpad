#!/usr/bin/env node
/**
 * Offline integrity checker for OKPad manifests, SDK, and web config.
 * Verifies 100% address and quote-pair parity across:
 *   - deployments/xlayer-196.json
 *   - deployments/xlayer-196-live-tests.json
 *   - deployments/xlayer-196-quotes.json
 *   - sdk/src/addresses.ts & sdk/src/quotes.ts
 *   - web/lib/config.ts & web/lib/quotes.ts
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const repoRoot = path.resolve(import.meta.dirname, "..");

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relPath), "utf8"));
}

function readText(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function eqAddr(a, b, label) {
  assert.equal(
    String(a).toLowerCase(),
    String(b).toLowerCase(),
    `Address mismatch for ${label}: ${a} !== ${b}`,
  );
}

const deploy = readJson("deployments/xlayer-196.json");
const liveTests = readJson("deployments/xlayer-196-live-tests.json");
const quotesJson = readJson("deployments/xlayer-196-quotes.json");

const sdkAddressesSrc = readText("sdk/src/addresses.ts");
const sdkQuotesSrc = readText("sdk/src/quotes.ts");
const webConfigSrc = readText("web/lib/config.ts");
const webQuotesSrc = readText("web/lib/quotes.ts");

assert.equal(deploy.chainId, 196);
assert.equal(liveTests.chainId, 196);
assert.equal(quotesJson.chainId, 196);

const core = {
  DirectLaunchFactory: deploy.contracts.DirectLaunchFactory,
  FeeRouter: deploy.contracts.FeeRouter,
  LpLocker: deploy.contracts.LpLocker,
  TaxRouter: deploy.contracts.TaxRouter,
  platformTreasury: deploy.platformTreasury,
};

for (const [name, addr] of Object.entries(core)) {
  assert.match(addr, /^0x[0-9a-fA-F]{40}$/, `Invalid hex address for ${name}`);
  // live-tests.json records the historical V1 live test suite; verify against previousV1 when present
  const liveTestExpected = deploy.previousV1?.contracts?.[name] ?? (name === "platformTreasury" ? deploy.platformTreasury : addr);
  eqAddr(liveTests.contracts[name], liveTestExpected, `live-tests.${name}`);
  assert.ok(
    sdkAddressesSrc.toLowerCase().includes(addr.toLowerCase()),
    `sdk/src/addresses.ts missing ${name} (${addr})`,
  );
  assert.ok(
    webConfigSrc.toLowerCase().includes(addr.toLowerCase()),
    `web/lib/config.ts missing ${name} (${addr})`,
  );
}
eqAddr(quotesJson.factory, core.DirectLaunchFactory, "quotes.factory");

assert.equal(quotesJson.totalQuotes, 29);
assert.equal(quotesJson.quotes.length, 29);

const seenQuotes = new Set();
for (const q of quotesJson.quotes) {
  assert.match(q.address, /^0x[0-9a-fA-F]{40}$/, `Invalid quote address for ${q.symbol}`);
  const lower = q.address.toLowerCase();
  assert.ok(!seenQuotes.has(lower), `Duplicate quote address ${q.symbol}`);
  seenQuotes.add(lower);

  assert.ok(
    sdkQuotesSrc.toLowerCase().includes(lower) || sdkAddressesSrc.toLowerCase().includes(lower),
    `sdk missing quote ${q.symbol} (${q.address})`,
  );
  assert.ok(
    webQuotesSrc.toLowerCase().includes(lower),
    `web/lib/quotes.ts missing quote ${q.symbol} (${q.address})`,
  );
}

assert.equal(liveTests.launches.length, 5);
assert.equal(liveTests.after.tokenCount, 6);
assert.equal(liveTests.after.allSixLpNftsOwnedByLpLocker, true);
for (const launch of liveTests.launches) {
  eqAddr(launch.lpNftOwner, liveTests.contracts.LpLocker, `launch ${launch.symbol} lpNftOwner`);
}

for (const splitKey of ["sellTaxSplitWei", "lpFeeSplitWei"]) {
  const s = liveTests.oktax3SellAndFees[splitKey];
  const sum = BigInt(s.creator70) + BigInt(s.treasury10) + BigInt(s.buyback20);
  assert.equal(sum, BigInt(s.total), `${splitKey} 70/10/20 sum mismatch`);
}

console.log(
  `Manifest parity check passed: 4 core contracts + treasury + ${quotesJson.quotes.length} quote pairs + ${liveTests.launches.length} live test launches verified across deployments/, sdk/, and web/.`,
);
