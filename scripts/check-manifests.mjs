#!/usr/bin/env node
/**
 * Offline integrity checker for OKPad manifests, SDK, and web config.
 * Verifies 100% address and quote-pair parity across:
 *   - deployments/xlayer-196.json
 *   - deployments/xlayer-196-live-tests.json
 *   - deployments/xlayer-196-quotes.json
 *   - sdk/src/addresses.ts & sdk/src/quotes.ts
 *   - web/lib/config.ts & web/lib/quotes.ts
 *   - web/lib/suites.ts (V1.5 record, kept after the site moves to a newer version)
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

// Verify Holder Dividends & indexer parity + deploy block
const indexerYamlSrc = readText("indexer/config.yaml");
const indexerConfigSrc = readText("indexer/src/config.ts");
const indexerHandlersSrc = readText("indexer/src/handlers.ts");

const dividendContracts = {
  HolderDividendFactory: deploy.contracts.HolderDividendFactory,
  HolderDividendPool: deploy.contracts.HolderDividendPool,
};
for (const [name, addr] of Object.entries(dividendContracts)) {
  assert.match(addr, /^0x[0-9a-fA-F]{40}$/, `Invalid hex address for ${name}`);
  assert.ok(sdkAddressesSrc.toLowerCase().includes(addr.toLowerCase()), `sdk/src/addresses.ts missing ${name} (${addr})`);
  assert.ok(webConfigSrc.toLowerCase().includes(addr.toLowerCase()), `web/lib/config.ts missing ${name} (${addr})`);
}

for (const name of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "TaxRouter", "HolderDividendFactory"]) {
  const addr = deploy.contracts[name].toLowerCase();
  assert.ok(indexerYamlSrc.toLowerCase().includes(addr), `indexer/config.yaml missing ${name} (${addr})`);
  assert.ok(indexerConfigSrc.toLowerCase().includes(addr), `indexer/src/config.ts missing ${name} (${addr})`);
  if (name !== "HolderDividendFactory") {
    assert.ok(indexerHandlersSrc.toLowerCase().includes(addr), `indexer/src/handlers.ts missing ${name} (${addr})`);
  }
}

const deployBlock = String(deploy.deploymentBlock);
assert.match(deployBlock, /^\d+$/, "Missing deploymentBlock in deployments/xlayer-196.json");
const deployBlockUnderscored = deployBlock.replace(/\B(?=(\d{3})+(?!\d))/g, "_");
assert.ok(
  sdkAddressesSrc.includes(deployBlock) || sdkAddressesSrc.includes(deployBlockUnderscored),
  `sdk/src/addresses.ts missing deployBlock ${deployBlock}`,
);
assert.ok(
  webConfigSrc.includes(deployBlock) || webConfigSrc.includes(deployBlockUnderscored),
  `web/lib/config.ts missing deployBlock ${deployBlock}`,
);
assert.ok(indexerYamlSrc.includes(deployBlock), `indexer/config.yaml missing startBlock ${deployBlock}`);
assert.ok(
  indexerConfigSrc.includes(deployBlock) || indexerConfigSrc.includes(deployBlockUnderscored),
  `indexer/src/config.ts missing START_BLOCK ${deployBlock}`,
);
assert.ok(
  indexerHandlersSrc.includes(deployBlock) || indexerHandlersSrc.includes(deployBlockUnderscored),
  `indexer/src/handlers.ts missing DEPLOY_BLOCK ${deployBlock}`,
);

// The V1.5 suite in web/lib/suites.ts must stay the real V1.5 deployment, before and after the V1.6 switch.
const v15 = String(deploy.version).startsWith("1.5") ? deploy : deploy.previousV1_5;
assert.ok(v15, "deployments/xlayer-196.json has no V1.5 record");
const suitesSrc = readText("web/lib/suites.ts");
const v15Suite = suitesSrc.match(/V1_5_SUITE: ProtocolSuite = \{([\s\S]*?)\n\};/)?.[1];
assert.ok(v15Suite, "web/lib/suites.ts missing V1_5_SUITE");
for (const [field, name] of [
  ["factory", "DirectLaunchFactory"],
  ["feeRouter", "FeeRouter"],
  ["lpLocker", "LpLocker"],
  ["taxRouter", "TaxRouter"],
  ["dividendFactory", "HolderDividendFactory"],
]) {
  eqAddr(v15Suite.match(new RegExp(`${field}: "(0x[0-9a-fA-F]{40})"`))?.[1], v15.contracts[name], `suites.V1_5_SUITE.${field}`);
}
assert.equal(v15Suite.match(/deployBlock: (\d+)n/)?.[1], String(v15.deploymentBlock), "suites.V1_5_SUITE.deployBlock");

// The SDK and indexer keep the same V1.5 record, so their tools still find V1.5 tokens after the switch.
const sdkSuite = readText("sdk/src/suites.ts").match(/V1_5_SUITE: ProtocolSuite = \{([\s\S]*?)\n\};/)?.[1];
assert.ok(sdkSuite, "sdk/src/suites.ts missing V1_5_SUITE");
for (const [field, name] of [
  ["factory", "DirectLaunchFactory"],
  ["feeRouter", "FeeRouter"],
  ["lpLocker", "LpLocker"],
  ["taxRouter", "TaxRouter"],
  ["dividendFactory", "HolderDividendFactory"],
]) {
  eqAddr(sdkSuite.match(new RegExp(`${field}: "(0x[0-9a-fA-F]{40})"`))?.[1], v15.contracts[name], `sdk.V1_5_SUITE.${field}`);
}
assert.equal(sdkSuite.match(/deployBlock: (\d[\d_]*)n/)?.[1]?.replace(/_/g, ""), String(v15.deploymentBlock), "sdk.V1_5_SUITE.deployBlock");
const indexerSuite = readText("indexer/src/suites.ts").match(/V1_5_INDEXER_SUITE: LegacySuite = \{([\s\S]*?)\n\};/)?.[1];
assert.ok(indexerSuite, "indexer/src/suites.ts missing V1_5_INDEXER_SUITE");
for (const name of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "TaxRouter", "HolderDividendFactory"]) {
  eqAddr(indexerSuite.match(new RegExp(`${name}: "(0x[0-9a-fA-F]{40})"`))?.[1], v15.contracts[name], `indexer.V1_5_INDEXER_SUITE.${name}`);
}
assert.equal(indexerSuite.match(/deployBlock: (\d[\d_]*)n/)?.[1]?.replace(/_/g, ""), String(v15.deploymentBlock), "indexer.V1_5_INDEXER_SUITE.deployBlock");

// Current owner must agree across the live manifests, the V1.6 ownership snapshot, and the docs that name the owner.
const v16 = readJson("deployments/xlayer-196-v1-6.json");
assert.match(deploy.owner, /^0x[0-9a-fA-F]{40}$/, "deployments/xlayer-196.json owner");
eqAddr(v16.owner, deploy.owner, "xlayer-196-v1-6.owner");
eqAddr(v16.deployer, deploy.deployer, "xlayer-196-v1-6.deployer");
assert.notEqual(String(deploy.owner).toLowerCase(), String(deploy.deployer).toLowerCase(), "owner must be distinct from deployer after the ownership move");
for (const [name, row] of Object.entries(v16.v16Checks?.ownership ?? {})) {
  eqAddr(row.owner, deploy.owner, `v16Checks.ownership.${name}.owner`);
}
for (const doc of ["docs/admin-powers.md", "docs/contracts.md", "docs/risks.md", "docs/security/threat-model.md", "docs/security/internal-reviews.md"]) {
  const text = readText(doc);
  assert.ok(text.toLowerCase().includes(String(deploy.owner).toLowerCase()), `${doc} missing current owner ${deploy.owner}`);
  assert.ok(!text.toLowerCase().includes(String(deploy.deployer).toLowerCase()), `${doc} still names the deployer as owner`);
}
const keeperConfig = readText("keeper/src/config.ts");
assert.ok(keeperConfig.toLowerCase().includes(String(deploy.owner).toLowerCase()), "keeper/src/config.ts missing current owner");
assert.ok(keeperConfig.toLowerCase().includes(String(deploy.deployer).toLowerCase()), "keeper/src/config.ts missing deployer");
const moderation = readText("web/lib/moderation.ts");
assert.ok(moderation.toLowerCase().includes(String(deploy.owner).toLowerCase()), "web/lib/moderation.ts missing current owner");
const multisig = readText("scripts/v16/MULTISIG.md");
assert.match(multisig, /export CURRENT_OWNER=.*\.owner/, "scripts/v16/MULTISIG.md must read CURRENT_OWNER from .owner");
assert.doesNotMatch(multisig, /export CURRENT_OWNER=.*\.deployer/, "scripts/v16/MULTISIG.md still reads CURRENT_OWNER from .deployer");
assert.doesNotMatch(multisig, /moving ownership from the deployer wallet/, "scripts/v16/MULTISIG.md still says ownership moves from the deployer");

console.log(
  `Manifest parity check passed: 6 core contracts + treasury + owner + deploy block ${deployBlock} + ${quotesJson.quotes.length} quote pairs + ${liveTests.launches.length} live test launches verified across deployments/, sdk/, web/, and indexer/.`,
);
