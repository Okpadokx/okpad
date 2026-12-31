#!/usr/bin/env node
/**
 * Read-only check: owner() on every owned OKPad contract must match the owner
 * recorded in deployments/xlayer-196.json. Sends no transaction and needs no key.
 *
 *   node scripts/check-owner-onchain.mjs
 *   XLAYER_RPC_URL=https://rpc.xlayer.tech node scripts/check-owner-onchain.mjs
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");
const OWNER_SEL = "0x8da5cb5b";
const DEFAULT_RPCS = ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"];

const CURRENT_OWNABLE = [
  "DirectLaunchFactory",
  "FeeRouter",
  "LpLocker",
  "LaunchpadTokenDeployer",
  "HolderDividendFactory",
];
const LEGACY_OWNABLE = ["DirectLaunchFactory", "FeeRouter", "LpLocker"];

export function ownedContracts(manifest) {
  const rows = [];
  const push = (version, contracts, names) => {
    for (const name of names) {
      const address = contracts?.[name];
      assert.ok(address, `${version} missing ${name}`);
      rows.push({ version, name, address });
    }
  };
  push(String(manifest.version), manifest.contracts, CURRENT_OWNABLE);
  push("1.5", manifest.previousV1_5?.contracts, CURRENT_OWNABLE);
  for (const [key, version] of [
    ["previousV1_4", "1.4"],
    ["previousV1_3", "1.3"],
    ["previousV1_2", "1.2"],
    ["previousV1_1", "1.1"],
    ["previousV1", "1"],
  ]) {
    push(version, manifest[key]?.contracts, LEGACY_OWNABLE);
  }
  return rows;
}

function decodeAddr(hex) {
  assert.ok(typeof hex === "string" && hex.length >= 66, `owner() returned ${hex}`);
  return ("0x" + hex.slice(-40)).toLowerCase();
}

async function rpcCall(rpcUrl, method, params) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} from ${rpcUrl}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC error (${method}): ${body.error.message}`);
  return body.result;
}

export async function readOwner(rpcUrl, address) {
  return decodeAddr(await rpcCall(rpcUrl, "eth_call", [{ to: address, data: OWNER_SEL }, "latest"]));
}

export async function checkOwners({ manifest, rpcUrl, read = readOwner } = {}) {
  const expected = String(manifest.owner).toLowerCase();
  assert.match(expected, /^0x[0-9a-f]{40}$/, "manifest owner");
  const rows = ownedContracts(manifest);
  assert.equal(rows.length, 25, `expected 25 owned contracts, found ${rows.length}`);
  const mismatches = [];
  for (const row of rows) {
    const owner = await read(rpcUrl, row.address);
    if (owner !== expected) mismatches.push(`${row.version} ${row.name} ${row.address} owner=${owner}`);
  }
  return { expected, rows, mismatches };
}

async function pickRpc(urls) {
  let last;
  for (const url of urls) {
    try {
      const chainId = Number(BigInt(await rpcCall(url, "eth_chainId", [])));
      assert.equal(chainId, 196, `Expected X Layer Mainnet 196, got ${chainId} from ${url}`);
      return url;
    } catch (err) {
      last = err;
    }
  }
  throw last ?? new Error("no RPC URL");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "deployments/xlayer-196.json"), "utf8"));
  const urls = process.env.XLAYER_RPC_URL ? [process.env.XLAYER_RPC_URL] : DEFAULT_RPCS;
  const rpcUrl = await pickRpc(urls);
  const { expected, rows, mismatches } = await checkOwners({ manifest, rpcUrl });
  if (mismatches.length) {
    console.error(`owner() mismatch against ${manifest.owner} on ${rpcUrl}:`);
    for (const line of mismatches) console.error("  -", line);
    process.exit(1);
  }
  console.log(`owner() matches ${manifest.owner} on ${rows.length} contracts via ${rpcUrl}`);
}
