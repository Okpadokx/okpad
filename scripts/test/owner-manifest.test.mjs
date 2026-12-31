import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { checkOwners, ownedContracts } from "../check-owner-onchain.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196.json"), "utf8"));
const v16 = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196-v1-6.json"), "utf8"));
const OWNER = "0x448311052223c8b090e9f5d0d5e33881f3ae97af";
const DEPLOYER = "0xf9ca8656f11e9f867363fd42a737c6837244ba1a";

test("manifests name the current owner and keep the deployer address", () => {
  assert.equal(manifest.owner.toLowerCase(), OWNER);
  assert.equal(v16.owner.toLowerCase(), OWNER);
  assert.equal(manifest.deployer.toLowerCase(), DEPLOYER);
  assert.equal(v16.deployer.toLowerCase(), DEPLOYER);
  for (const row of Object.values(v16.v16Checks.ownership)) {
    assert.equal(row.owner.toLowerCase(), OWNER);
  }
});

test("ownedContracts lists the 25 ownable deployments", () => {
  const rows = ownedContracts(manifest);
  assert.equal(rows.length, 25);
  assert.equal(new Set(rows.map((r) => r.address.toLowerCase())).size, 25);
});

test("checkOwners fails when one contract still reports the deployer", async () => {
  const rows = ownedContracts(manifest);
  const stale = rows[0].address.toLowerCase();
  const read = async (_rpc, address) => (address.toLowerCase() === stale ? DEPLOYER : OWNER);
  const result = await checkOwners({ manifest, rpcUrl: "http://unused", read });
  assert.equal(result.mismatches.length, 1);
  assert.match(result.mismatches[0], /owner=0xf9ca8656f11e9f867363fd42a737c6837244ba1a/);
});

test("checkOwners passes when every contract reports the manifest owner", async () => {
  const read = async () => OWNER;
  const result = await checkOwners({ manifest, rpcUrl: "http://unused", read });
  assert.deepEqual(result.mismatches, []);
});

test("the multisig handover reads the current owner, not the deployer", () => {
  const text = fs.readFileSync(path.join(REPO, "scripts/v16/MULTISIG.md"), "utf8");
  assert.match(text, /export CURRENT_OWNER=.*\.owner/);
  assert.doesNotMatch(text, /export CURRENT_OWNER=.*\.deployer/);
  assert.doesNotMatch(text, /moving ownership from the deployer wallet/);
});
