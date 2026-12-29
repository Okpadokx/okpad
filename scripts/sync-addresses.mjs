#!/usr/bin/env node
/**
 * Generate or verify Markdown contract address tables from deployments/xlayer-196.json.
 *
 * Usage:
 *   node scripts/sync-addresses.mjs --write   # update generated blocks in place
 *   node scripts/sync-addresses.mjs --check   # fail with non-zero exit if any block drifts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const DEPLOY_PATH = path.join(repoRoot, "deployments", "xlayer-196.json");
const START_MARKER = "<!-- BEGIN:GENERATED_ADDRESSES -->";
const END_MARKER = "<!-- END:GENERATED_ADDRESSES -->";

const TARGET_FILES = [
  "README.md",
  "SECURITY.md",
  "docs/contracts.md",
];

const CONTRACT_ORDER = [
  { key: "DirectLaunchFactory", label: "DirectLaunchFactory" },
  { key: "FeeRouter", label: "FeeRouter" },
  { key: "LpLocker", label: "LpLocker" },
  { key: "TaxRouter", label: "TaxRouter" },
  { key: "LaunchpadTokenDeployer", label: "LaunchpadTokenDeployer" },
  { key: "HolderDividendFactory", label: "HolderDividendFactory" },
  { key: "HolderDividendPool", label: "HolderDividendPool (impl)" },
];

function buildTable(deploy) {
  const explorer = (deploy.explorer || "https://www.okx.com/web3/explorer/xlayer").replace(/\/+$/, "");
  const sourcify = (typeof deploy.sourcify === "string" ? deploy.sourcify : "https://repo.sourcify.dev/196").replace(/\/+$/, "");
  const lines = [
    "| Contract | Address | Explorer | Sourcify |",
    "| --- | --- | --- | --- |",
  ];
  for (const { key, label } of CONTRACT_ORDER) {
    const addr = deploy.contracts?.[key];
    if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      throw new Error(`Missing or invalid address for ${key} in deployments/xlayer-196.json`);
    }
    lines.push(
      `| \`${label}\` | \`${addr}\` | [OKX Explorer](${explorer}/address/${addr}) | [Verified](${sourcify}/${addr}) |`,
    );
  }
  return lines.join("\n");
}

function replaceBlock(content, table) {
  const startIdx = content.indexOf(START_MARKER);
  const endIdx = content.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { found: false, updated: content };
  }
  const before = content.slice(0, startIdx + START_MARKER.length);
  const after = content.slice(endIdx);
  return {
    found: true,
    updated: `${before}\n${table}\n${after}`,
  };
}

const args = new Set(process.argv.slice(2));
const modeWrite = args.has("--write");
const modeCheck = args.has("--check") || !modeWrite;

const deploy = JSON.parse(fs.readFileSync(DEPLOY_PATH, "utf8"));
const table = buildTable(deploy);

let drifted = [];
let missingMarkers = [];
let updatedCount = 0;

for (const relPath of TARGET_FILES) {
  const absPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(absPath)) continue;
  const orig = fs.readFileSync(absPath, "utf8");
  const { found, updated } = replaceBlock(orig, table);
  if (!found) {
    missingMarkers.push(relPath);
    continue;
  }
  if (orig !== updated) {
    if (modeWrite) {
      fs.writeFileSync(absPath, updated, "utf8");
      updatedCount++;
    } else {
      drifted.push(relPath);
    }
  }
}

if (missingMarkers.length > 0 && modeCheck && !modeWrite) {
  console.error("Missing address table markers in:", missingMarkers.join(", "));
  process.exit(1);
}

if (modeWrite) {
  console.log(`Synced address tables from deployments/xlayer-196.json (version ${deploy.version}); updated ${updatedCount} file(s).`);
} else if (drifted.length > 0) {
  console.error("Address tables out of sync with deployments/xlayer-196.json:", drifted.join(", "));
  console.error("Run: node scripts/sync-addresses.mjs --write");
  process.exit(1);
} else {
  console.log(`Address table check passed for ${TARGET_FILES.length} file(s) against deployments/xlayer-196.json (version ${deploy.version}).`);
}
