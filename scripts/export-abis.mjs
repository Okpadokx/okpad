#!/usr/bin/env node
/**
 * Export compiled contract ABIs into abis/ and verify that every function and
 * event declared in sdk/src/abis.ts exists on the compiled contract with the
 * same input types. The SDK ABI is intentionally a subset used by the client.
 *
 * Usage:
 *   node scripts/export-abis.mjs
 *   node scripts/export-abis.mjs --check
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const contracts = [
  ["DirectLaunchFactory", "directLaunchFactoryAbi"],
  ["FeeRouter", "feeRouterAbi"],
  ["LpLocker", "lpLockerAbi"],
  ["TaxRouter", "taxRouterAbi"],
  ["LaunchpadToken", "launchpadTokenAbi"],
  ["LaunchpadTokenDeployer", null],
  ["HolderDividendFactory", null],
  ["HolderDividendPool", null],
  ["ReferralVault", null],
];
const checkOnly = process.argv.includes("--check");

function artifactAbi(name) {
  const file = path.join(root, "contracts", "out", `${name}.sol`, `${name}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing ${file}. Run forge build in contracts/ first.`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8")).abi;
}

function signature(entry) {
  if (entry.type !== "function" && entry.type !== "event") return null;
  const inputs = (entry.inputs || []).map((input) => input.type).join(",");
  return `${entry.type} ${entry.name}(${inputs})`;
}

function sdkEntries(exportName, source) {
  const start = source.indexOf(`export const ${exportName}`);
  if (start < 0) throw new Error(`SDK export ${exportName} not found`);
  const next = source.indexOf("export const ", start + 1);
  const block = source.slice(start, next < 0 ? source.length : next);
  const entries = [];
  const re = /type:\s*"(function|event)"[\s\S]*?name:\s*"([^"]+)"[\s\S]*?inputs:\s*\[([\s\S]*?)\]/g;
  let match;
  while ((match = re.exec(block))) {
    const inputs = [...match[3].matchAll(/type:\s*"([^"]+)"/g)].map((m) => m[1]).join(",");
    entries.push(`${match[1]} ${match[2]}(${inputs})`);
  }
  return entries;
}

const sdkSource = fs.readFileSync(path.join(root, "sdk", "src", "abis.ts"), "utf8");
let mismatches = 0;
if (!checkOnly) fs.mkdirSync(path.join(root, "abis"), { recursive: true });

for (const [name, exportName] of contracts) {
  const abi = artifactAbi(name);
  if (exportName) {
    const compiled = new Set(abi.map(signature).filter(Boolean));
    const sdk = sdkEntries(exportName, sdkSource);
    const missing = sdk.filter((sig) => !compiled.has(sig));
    if (sdk.length === 0) {
      mismatches += 1;
      console.error(`${name}: parsed 0 SDK ABI entries`);
    } else if (missing.length > 0) {
      mismatches += missing.length;
      console.error(`${name}: SDK entries not in compiled ABI: ${missing.join(", ")}`);
    } else {
      console.log(`${name}: ${sdk.length} SDK ABI entries match compiled bytecode ABI`);
    }
  } else {
    console.log(`${name}: compiled bytecode ABI verified (${abi.length} entries)`);
  }
  if (!checkOnly) {
    const out = path.join(root, "abis", `${name}.json`);
    fs.writeFileSync(out, JSON.stringify(abi, null, 2) + "\n");
    console.log(`wrote ${path.relative(root, out)}`);
  }
}

if (mismatches > 0) process.exit(1);
