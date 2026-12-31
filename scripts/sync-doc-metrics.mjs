#!/usr/bin/env node
/**
 * Generate or verify the recorded test baseline and deployment gas table in docs/testing.md.
 *
 *   node scripts/sync-doc-metrics.mjs --write --forge-log <file> [--commit <sha>]
 *   node scripts/sync-doc-metrics.mjs --check [--forge-log <file>]
 *
 * Test counts come from a real `forge test --no-match-path "*Fork*" --summary` log.
 * Gas figures come from deployments/xlayer-196.json (gasUsed of each CREATE transaction).
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const write = flag("--write");
const logPath = opt("--forge-log");

const TESTING = path.join(root, "docs", "testing.md");
const DEPLOY = path.join(root, "deployments", "xlayer-196.json");

function fmt(n) {
  return Number(n).toLocaleString("en-US");
}

function gasTable() {
  const deploy = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  const rows = (deploy.deploymentTransactions || []).filter((t) => t.type === "CREATE");
  if (rows.length === 0) throw new Error("No CREATE transactions in deployments/xlayer-196.json");
  const lines = [
    "| Contract | Deploy Gas | Block |",
    "| --- | --- | --- |",
  ];
  for (const t of rows) {
    const label = t.contract === "HolderDividendFactory"
      ? "`HolderDividendFactory` + `HolderDividendPool` impl"
      : "`" + t.contract + "`";
    lines.push(`| ${label} | ${fmt(t.gasUsed)} | ${fmt(t.block)} |`);
  }
  const blocks = rows.map((t) => t.block);
  const intro = `Recorded from [\`deployments/xlayer-196.json\`](../deployments/xlayer-196.json) (blocks \`${fmt(Math.min(...blocks))}\` to \`${fmt(Math.max(...blocks))}\`):`;
  return intro + "\n\n" + lines.join("\n");
}

function parseForgeLog(file) {
  const text = fs.readFileSync(file, "utf8");
  const suites = [...text.matchAll(/^Ran \d+ tests? for /gm)].length;
  const total = /(\d+) tests passed, (\d+) failed, (\d+) skipped/.exec(text);
  if (total) {
    return {
      suites,
      passed: Number(total[1]),
      failed: Number(total[2]),
      skipped: Number(total[3]),
    };
  }
  const rows = [...text.matchAll(/Suite result: \w+\. (\d+) passed; (\d+) failed; (\d+) skipped/g)];
  if (rows.length === 0) throw new Error("Could not find Foundry suite results in " + file);
  return {
    suites: rows.length,
    passed: rows.reduce((n, r) => n + Number(r[1]), 0),
    failed: rows.reduce((n, r) => n + Number(r[2]), 0),
    skipped: rows.reduce((n, r) => n + Number(r[3]), 0),
  };
}

function toolchain() {
  const toml = fs.readFileSync(path.join(root, "contracts", "foundry.toml"), "utf8");
  const solc = /solc_version\s*=\s*"([^"]+)"/.exec(toml)?.[1];
  const evm = /evm_version\s*=\s*"([^"]+)"/.exec(toml)?.[1];
  const runs = /optimizer_runs\s*=\s*(\d+)/.exec(toml)?.[1];
  const viaIr = /via_ir\s*=\s*true/.test(toml);
  let forge = "unknown";
  try {
    forge = execSync("forge --version", { encoding: "utf8" }).split("\n")[0].replace(/^forge Version:\s*/, "").trim();
  } catch {}
  return { forge, solc, evm, runs, viaIr };
}

function baselineBlock(result, commit) {
  const tc = toolchain();
  return [
    `- **Commit:** \`${commit}\` (V${JSON.parse(fs.readFileSync(DEPLOY, "utf8")).version} contracts)`,
    `- **Toolchain:** \`forge ${tc.forge}\` (\`solc ${tc.solc}\`, \`evm_version = "${tc.evm}"\`, \`via_ir = ${tc.viaIr}\`, \`optimizer_runs = ${tc.runs}\`)`,
    "- **Command:** `cd contracts && forge test --no-match-path \"*Fork*\" --summary`",
    `- **Result:** **${result.passed} passed, ${result.failed} failed, ${result.skipped} skipped** across **${result.suites} test suites**.`,
  ].join("\n");
}

function replaceBlock(content, start, end, body) {
  const s = content.indexOf(start);
  const e = content.indexOf(end);
  if (s === -1 || e === -1 || e < s) return { found: false, updated: content };
  return {
    found: true,
    updated: content.slice(0, s + start.length) + "\n" + body + "\n" + content.slice(e),
  };
}

const START_TEST = "<!-- BEGIN:GENERATED_TEST_BASELINE -->";
const END_TEST = "<!-- END:GENERATED_TEST_BASELINE -->";
const START_GAS = "<!-- BEGIN:GENERATED_DEPLOY_GAS -->";
const END_GAS = "<!-- END:GENERATED_DEPLOY_GAS -->";

let doc = fs.readFileSync(TESTING, "utf8");
const errors = [];

const gas = replaceBlock(doc, START_GAS, END_GAS, gasTable());
if (!gas.found) errors.push("docs/testing.md is missing generated deploy gas markers");
else if (gas.updated !== doc) {
  if (write) doc = gas.updated;
  else errors.push("Deployment gas table in docs/testing.md does not match deployments/xlayer-196.json");
}

if (logPath) {
  const result = parseForgeLog(logPath);
  const commit = opt("--commit") || execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
  const block = replaceBlock(doc, START_TEST, END_TEST, baselineBlock(result, commit));
  if (!block.found) errors.push("docs/testing.md is missing generated test baseline markers");
  else if (block.updated !== doc) {
    if (write) doc = block.updated;
    else errors.push("Recorded test baseline in docs/testing.md does not match " + logPath);
  }
  if (result.failed !== 0) errors.push(`Forge log reports ${result.failed} failed test(s)`);
} else if (!doc.includes(START_TEST) || !doc.includes(END_TEST)) {
  errors.push("docs/testing.md is missing generated test baseline markers");
}

if (write) fs.writeFileSync(TESTING, doc);

if (errors.length) {
  for (const e of errors) console.error(e);
  process.exit(1);
}
console.log(write ? "Updated generated metrics in docs/testing.md." : "Generated metrics check passed for docs/testing.md.");
