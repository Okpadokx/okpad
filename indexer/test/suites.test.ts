import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CONTRACTS, START_BLOCK, loadConfig } from "../src/config.js";
import {
  V1_5_INDEXER_SUITE,
  contractByAddress,
  effectiveStartBlock,
  indexedAddresses,
  legacyIndexerSuites,
} from "../src/suites.js";

const manifest = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../deployments/xlayer-196.json"), "utf8"),
) as { version: string; deploymentBlock: number; contracts: Record<string, string>; previousV1_5?: { deploymentBlock: number; contracts: Record<string, string> } };
const v15 = String(manifest.version).startsWith("1.5") ? manifest : manifest.previousV1_5!;
const switched = v15 !== manifest;
const lc = (a: string) => a.toLowerCase();

test("indexer V1.5 record matches the deployment manifest", () => {
  assert.ok(v15, "manifest has a V1.5 record");
  for (const name of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "TaxRouter", "HolderDividendFactory"] as const) {
    assert.equal(lc(V1_5_INDEXER_SUITE.contracts[name]), lc(v15.contracts[name]!));
  }
  assert.equal(V1_5_INDEXER_SUITE.deployBlock, BigInt(v15.deploymentBlock));
});

test("scanner watches the V1.5 contracts, and lists them once before and after the switch", () => {
  const watched = indexedAddresses();
  for (const address of Object.values(V1_5_INDEXER_SUITE.contracts)) assert.ok(watched.includes(lc(address)), address);
  for (const address of Object.values(CONTRACTS)) assert.ok(watched.includes(lc(address)), address);
  assert.equal(new Set(watched).size, watched.length);
  assert.equal(legacyIndexerSuites().length, switched ? 1 : 0);
  assert.equal(watched.length, switched ? 10 : 5);
});

test("logs from V1.5 contracts decode to their contract names", () => {
  const map = contractByAddress();
  for (const [name, address] of Object.entries(V1_5_INDEXER_SUITE.contracts)) {
    assert.equal(map.get(lc(address)), name);
  }
});

test("default start block still covers V1.5 launches; an explicit start block is kept", () => {
  assert.equal(loadConfig({}).startBlock, BigInt(v15.deploymentBlock));
  assert.equal(effectiveStartBlock(START_BLOCK), BigInt(v15.deploymentBlock));
  assert.equal(loadConfig({ INDEXER_START_BLOCK: "123" }).startBlock, 123n);
});
