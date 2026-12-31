#!/usr/bin/env node
/**
 * OKPad V1.5 -> V1.6 site/tooling migration, one command.
 *
 * Fills the V1.6 contract addresses, deployment block and deployment transactions from the
 * deployment JSON written by scripts/v16/deploy-v16.mjs into every place the site and tools
 * hardcode them (web/lib/suites.ts keeps the V1.5 addresses on purpose, so V1.5 tokens still work):
 *   deployments/xlayer-196.json (manifest; the V1.5 deployment is archived as previousV1_5)
 *   deployments/xlayer-196-quotes.json (factory)
 *   web (lib/config.ts, lib/marketDataParsers.ts, components/SiteFooter.tsx, public/llms.txt, scripts, tests)
 *   sdk (src/addresses.ts, tests, README), cli (README), mcp (tests), indexer (config, handlers, yaml, README, tests),
 *   keeper (fallback config), scripts/verify-production.mjs. Current docs and root markdown are listed at the end for a manual update (they mix V1.5 tx hashes and wording).
 * Never edits contracts/. Never commits, pushes, merges, deploys or sends transactions.
 *
 * Usage:
 *   node scripts/v16-migrate/migrate-v16.mjs --deployment <v16-deploy.json> [--e2e <results.json|dir>]
 *        [--repo <checkout>] [--dry-run] [--rehearsal] [--include-contracts-scripts] [--test]
 *
 * Also replaces LAUNCHPAD_TOKEN_CREATION_CODE (web, sdk) with the bytecode recorded in the deployment JSON, so custom
 * token addresses are predicted for the V1.6 suite.
 *
 *   --e2e        required for real writes; its launched test tokens are added to HIDDEN_EXPLORE_TOKENS (web) and
 *                HIDDEN_TEST_TOKENS (keeper, scripts/verify-production.mjs).
 *   --dry-run    print the planned changes without writing.
 *   --rehearsal  allow a fork/sample deployment and fork e2e results (never for the real switch).
 *   --include-contracts-scripts  also replace V1.5 addresses in contracts/script/*.s.sol (off by default).
 *   --test       after migrating, run the offline package suites (manifests, sdk, cli, mcp, indexer, keeper, web unit).
 *
 * Safe to rerun: once the manifest points at the V1.6 factory, a second run changes nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ARTIFACT, CREATION_CODE_FILES, codeFromArtifact, codeSha256, readConstant, replaceConstant } from "../token-creation-code.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_KEYS = [
  "FeeRouter",
  "LpLocker",
  "LaunchpadTokenDeployer",
  "DirectLaunchFactory",
  "TaxRouter",
  "HolderDividendFactory",
  "HolderDividendPool",
];
const HISTORICAL = [
  /^CHANGELOG\.md$/,
  /^docs\/V1_[0-5](_\d)?_.*\.md$/,
  /^docs\/INTERNAL_REVIEW_HISTORY\.md$/,
  /^docs\/AUDIT_READINESS_REPORT\.md$/,
  /^docs\/SECURITY_AUDIT_REPORT\.md$/,
  /^deployments\/xlayer-196-live-tests\.json$/,
  // Permanent record of earlier suites: V1.5 tokens keep trading and paying out through it.
  /^web\/lib\/suites\.ts$/,
  // Code hashes belong to the address they were read from. Rerun scripts/pin-code-hashes.mjs after migrating.
  /^web\/lib\/codeHashes\.ts$/,
  /^web\/lib\/__tests__\/suites(Single)?\.test\.ts$/,
  // These name the V1.5 factory on purpose: it never takes pair coins.
  /^web\/lib\/__tests__\/pairCoinsV15\.test\.ts$/,
  /^sdk\/test\/pair-coins\.test\.mjs$/,
  // Same for the SDK and indexer records of earlier suites.
  /^sdk\/src\/suites\.ts$/,
  /^indexer\/src\/suites\.ts$/,
];
const SKIP_DIRS = new Set(["node_modules", ".git", "out", "cache", "dist", ".next", ".test-dist", "broadcast", "coverage"]);
const TEXT_EXT = /\.(ts|tsx|mjs|cjs|js|json|md|txt|yaml|yml)$/;

const log = (...a) => console.log("[v16-migrate]", ...a);
function fail(msg) {
  console.error("[v16-migrate] ERROR: " + msg);
  process.exit(1);
}
const lc = (v) => String(v).toLowerCase();
const isAddr = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function parseArgs(argv) {
  const o = {
    repo: path.resolve(HERE, "..", ".."),
    deployment: null,
    e2e: null,
    dryRun: false,
    rehearsal: false,
    includeContractsScripts: false,
    test: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo") o.repo = path.resolve(argv[++i]);
    else if (a === "--deployment") o.deployment = argv[++i];
    else if (a === "--e2e") o.e2e = argv[++i];
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--rehearsal") o.rehearsal = true;
    else if (a === "--include-contracts-scripts") o.includeContractsScripts = true;
    else if (a === "--test") o.test = true;
    else if (a === "--skip-tests") o.test = false;
    else if (a === "-h" || a === "--help") {
      console.log(
        "usage: node scripts/v16-migrate/migrate-v16.mjs --deployment <v16-deploy.json> [--e2e <results.json|dir>] [--repo <dir>] [--dry-run] [--rehearsal] [--include-contracts-scripts] [--test]",
      );
      process.exit(0);
    } else fail("unknown argument " + a);
  }
  if (!o.deployment) fail("--deployment <v16-deploy.json> is required");
  return o;
}

let viem = null;
async function loadViem(repo) {
  for (const p of ["sdk/node_modules/viem", "web/node_modules/viem", "keeper/node_modules/viem", "cli/node_modules/viem"]) {
    const abs = path.join(repo, p);
    if (!fs.existsSync(abs)) continue;
    try {
      viem = await import(path.join(abs, "_esm", "index.js"));
      return;
    } catch {}
    try {
      viem = await import(abs);
      return;
    } catch {}
  }
}
function checksum(addr) {
  try {
    if (viem && viem.getAddress) return viem.getAddress(lc(addr));
  } catch {}
  return addr;
}
/** Keep the letter case style of the occurrence being replaced. */
function matchCase(original, next) {
  const body = original.slice(2);
  if (body === body.toLowerCase()) return lc(next);
  if (body === body.toUpperCase()) return "0x" + next.slice(2).toUpperCase();
  return checksum(next);
}
const underscore = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "_");

function walk(dir, repo, out, includeContractsScripts) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(repo, abs).split(path.sep).join("/");
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (rel === "contracts") {
        if (includeContractsScripts && fs.existsSync(path.join(abs, "script"))) walk(path.join(abs, "script"), repo, out, true);
        continue;
      }
      if (rel === "scripts/v16-migrate") continue;
      if (rel === "docs") continue;
      walk(abs, repo, out, includeContractsScripts);
      continue;
    }
    const sol = includeContractsScripts && rel.startsWith("contracts/script/") && e.name.endsWith(".sol");
    if (!TEXT_EXT.test(e.name) && !sol) continue;
    if (HISTORICAL.some((h) => h.test(rel))) continue;
    if (!rel.includes("/") && rel.endsWith(".md")) continue; // root markdown: report only
    out.push(rel);
  }
}

async function main() {
  const o = parseArgs(process.argv);
  const repo = o.repo;
  if (!fs.existsSync(path.join(repo, "deployments/xlayer-196.json"))) fail(repo + " is not an OKPad checkout (deployments/xlayer-196.json missing)");
  await loadViem(repo);

  // ---------- inputs ----------
  if (!fs.existsSync(o.deployment)) fail("deployment JSON not found: " + o.deployment);
  const dep = readJson(o.deployment);
  if (Number(dep.chainId) !== 196) fail("deployment chainId is not 196");
  if (!/^1\.6/.test(String(dep.version || ""))) fail("deployment version is " + dep.version + " (expected 1.6.x)");
  const C = { ...(dep.contracts || {}) };
  if (!isAddr(C.HolderDividendPool) && dep.deployments?.HolderDividendPoolImplementation?.address) {
    C.HolderDividendPool = dep.deployments.HolderDividendPoolImplementation.address;
  }
  for (const k of CONTRACT_KEYS) if (!isAddr(C[k])) fail("deployment JSON missing contracts." + k);
  for (const k of CONTRACT_KEYS) C[k] = checksum(C[k]);
  if (new Set(CONTRACT_KEYS.map((k) => lc(C[k]))).size !== CONTRACT_KEYS.length) fail("deployment JSON has duplicate contract addresses");
  const depBlock = Number(dep.deploymentBlock ?? dep.deployBlock);
  if (!Number.isInteger(depBlock) || depBlock <= 0) fail("deployment JSON has no deploymentBlock");
  const forkLike =
    dep.sample === true || /fork|sample|anvil|local/i.test(String(dep.network || "")) || /fork|sample/i.test(path.basename(o.deployment));
  if (forkLike && !o.rehearsal) fail("deployment looks like a fork/sample (" + (dep.network || path.basename(o.deployment)) + "); pass --rehearsal only for rehearsals");
  if (dep.v16Checks) {
    if (dep.v16Checks.allTwoStep === false) fail("deployment v16Checks.allTwoStep is false");
    if (dep.v16Checks.launchObservationCardinality && String(dep.v16Checks.launchObservationCardinality) !== "300") {
      fail("deployment launchObservationCardinality is " + dep.v16Checks.launchObservationCardinality + " (expected 300)");
    }
  }

  // Creation bytecode for custom token addresses. deploy-v16.mjs records it after finding it in the deployed
  // LaunchpadTokenDeployer; a local build alone is no proof, so it is accepted for rehearsals only.
  let tokenCode = dep.launchpadTokenCreationCode || null;
  if (!tokenCode) {
    const artifact = path.join(repo, ARTIFACT);
    if (!o.rehearsal) {
      fail(
        "deployment JSON has no launchpadTokenCreationCode, so custom token addresses cannot be tied to the deployed LaunchpadTokenDeployer. " +
          "Deploy with the current scripts/v16/deploy-v16.mjs, or add that field after checking the build with eth_getCode.",
      );
    }
    if (fs.existsSync(artifact)) tokenCode = codeFromArtifact(artifact);
    log("WARN: rehearsal without launchpadTokenCreationCode; " + (tokenCode ? "using the local build" : "creation code left unchanged"));
  }

  let tokens = [];
  if (!o.e2e && !o.rehearsal) {
    if (!o.dryRun) fail("a real migration requires --e2e with completed mainnet test results");
    log("WARN: preview only; a real migration requires completed mainnet test results (--e2e)");
  }
  if (o.e2e) {
    let p = path.resolve(o.e2e);
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "results.json");
    if (!fs.existsSync(p)) fail("e2e results not found: " + p);
    const e2e = readJson(p);
    const sum = e2e.summary || {};
    if (e2e.dryRun === true) fail("e2e results are from a dry run");
    if (sum.result !== "PASS" || Number(sum.failures || 0) !== 0) fail("e2e did not pass: result=" + sum.result + " failures=" + sum.failures);
    if (e2e.isLocalFork === true && !o.rehearsal) fail("e2e results are from a local fork; pass --rehearsal only for rehearsals");
    if (!o.rehearsal) {
      if (e2e.chainId !== 196 || e2e.dryRun !== false || e2e.isLocalFork !== false) {
        fail("e2e results must explicitly record a non-fork, non-dry-run chain 196 run");
      }
      if (e2e.deployment?.version !== dep.version) fail("e2e deployment version does not match");
      if (e2e.error || sum.failures !== 0) fail("e2e results contain an error or no explicit zero failure count");
      const checks = e2e.checks;
      if (!Array.isArray(checks) || !checks.length || checks.some((c) => c?.ok !== true && !(c?.ok === null && c?.warn === true))) {
        fail("e2e results must include the completed checks with no failed or unknown result");
      }
      if (sum.checks !== checks.length || sum.passed !== checks.filter((c) => c.ok === true).length ||
          sum.warnings !== checks.filter((c) => c.warn === true).length) {
        fail("e2e summary does not agree with the recorded checks");
      }
      if (!checks.some((c) => c.ok === true && /^net OKB spent is under /.test(c.name || ""))) {
        fail("e2e results are missing the final net-spend check");
      }
    }
    const ec = e2e.deployment?.contracts || {};
    const pairs = [
      ["feeRouter", "FeeRouter"],
      ["locker", "LpLocker"],
      ["factory", "DirectLaunchFactory"],
      ["taxRouter", "TaxRouter"],
      ["divFactory", "HolderDividendFactory"],
      ["tokenDeployer", "LaunchpadTokenDeployer"],
    ];
    for (const [a, b] of pairs) {
      if (!o.rehearsal && !isAddr(ec[a])) fail("e2e results missing a valid " + b + " address");
      if (ec[a] && lc(ec[a]) !== lc(C[b])) fail("e2e results were run against a different " + b + ": " + ec[a] + " vs " + C[b]);
    }
    const launches = Array.isArray(e2e.launches) ? e2e.launches : Array.isArray(sum.launches) ? sum.launches : [];
    for (const l of launches) {
      if (!isAddr(l.token)) fail("e2e launch without a token address");
      if (!o.rehearsal && !/^0x[0-9a-fA-F]{64}$/.test(l.launchTx || "")) fail("e2e launch without a transaction hash");
      tokens.push({ address: lc(l.token), symbol: l.symbol || "V16TEST", mode: l.mode || "launch" });
    }
    if (tokens.length === 0) fail("e2e results contain no launched tokens");
    if (!o.rehearsal) {
      for (const mode of ["erc20_usdc_quote", "holder_dividend_auto_okb", "taxed_okb"]) {
        if (!tokens.some((t) => t.mode === mode)) fail("e2e results missing launch mode " + mode);
      }
      if (new Set(tokens.map((t) => t.address)).size !== tokens.length) fail("e2e results contain duplicate launched tokens");
    }
  }

  // ---------- current state ----------
  const manifestPath = path.join(repo, "deployments/xlayer-196.json");
  const manifest = readJson(manifestPath);
  const already = lc(manifest.contracts.DirectLaunchFactory) === lc(C.DirectLaunchFactory);
  const old = already && manifest.previousV1_5 ? manifest.previousV1_5 : manifest;
  if (!already && !/^1\.5/.test(String(manifest.version))) log("WARN: manifest version is " + manifest.version + " (expected 1.5 before migrating)");
  const OLD = {};
  for (const k of CONTRACT_KEYS) {
    if (!isAddr(old.contracts?.[k])) fail("current manifest missing contracts." + k);
    OLD[k] = old.contracts[k];
  }
  const oldBlock = Number(old.deploymentBlock);
  const map = new Map();
  for (const k of CONTRACT_KEYS) if (lc(OLD[k]) !== lc(C[k])) map.set(lc(OLD[k]), { key: k, next: C[k] });
  log(
    (already ? "manifest already on V1.6; checking for leftovers. " : "") +
      "V1.5 block " + oldBlock + " -> V1.6 block " + depBlock + ", " + map.size + " address(es) to replace",
  );

  const changes = [];
  const files = [];
  walk(repo, repo, files, o.includeContractsScripts);
  const planned = new Map();
  const stage = (rel, txt) => planned.set(rel, txt);
  const current = (rel) => (planned.has(rel) ? planned.get(rel) : fs.readFileSync(path.join(repo, rel), "utf8"));

  // ---------- 1. manifest (structural) ----------
  {
    const m = JSON.parse(JSON.stringify(manifest));
    if (!already) {
      const archive = {
        version: manifest.version,
        deployedAt: manifest.deployedAt,
        deploymentBlock: manifest.deploymentBlock,
        contracts: manifest.contracts,
      };
      if (manifest.launchpadTokenCreationCodeSha256) archive.launchpadTokenCreationCodeSha256 = manifest.launchpadTokenCreationCodeSha256;
      if (manifest.deploymentTransactions) archive.deploymentTransactions = manifest.deploymentTransactions;
      if (manifest.v15Deployments) archive.v15Deployments = manifest.v15Deployments;
      const rebuilt = {};
      for (const [k, v] of Object.entries(m)) {
        if (k === "previousV1_5") continue;
        rebuilt[k] = v;
        if (k === "mainTokenLocked") rebuilt.previousV1_5 = archive;
      }
      if (!rebuilt.previousV1_5) rebuilt.previousV1_5 = archive;
      for (const k of Object.keys(m)) delete m[k];
      Object.assign(m, rebuilt);
    }
    m.version = "1.6";
    if (dep.deployedAt) m.deployedAt = dep.deployedAt;
    m.deploymentBlock = depBlock;
    if (dep.deployer) m.deployer = checksum(dep.deployer);
    if (dep.platformTreasury) m.platformTreasury = checksum(dep.platformTreasury);
    if (dep.buybackExecutor) m.buybackExecutor = checksum(dep.buybackExecutor);
    const contracts = {};
    for (const k of CONTRACT_KEYS) contracts[k] = C[k];
    for (const [k, v] of Object.entries(m.contracts || {})) if (!(k in contracts)) contracts[k] = v;
    m.contracts = contracts;
    if (tokenCode) m.launchpadTokenCreationCodeSha256 = codeSha256(tokenCode);
    if (Array.isArray(dep.deploymentTransactions)) m.deploymentTransactions = dep.deploymentTransactions;
    if (dep.deployments) {
      m.v16Deployments = dep.deployments;
      const st = Object.values(dep.deployments).map((d) => d && d.sourcify).filter(Boolean).map(String);
      if (st.length) {
        const ok = st.every((s) => /match|verified/i.test(s) && !/skipped|pending|fail/i.test(s));
        m.sourcify = ok
          ? { chainId: 196, status: [...new Set(st)].join(", "), verifiedAllSix: st.length >= 6, verifiedContracts: st.length }
          : { chainId: 196, status: [...new Set(st)].join(", ") };
      }
    }
    if (dep.commit) m.sourceCommit = dep.commit;
    const txt = JSON.stringify(m, null, 2) + "\n";
    if (txt !== fs.readFileSync(manifestPath, "utf8")) {
      stage("deployments/xlayer-196.json", txt);
      changes.push("deployments/xlayer-196.json: version 1.6, V1.6 contracts/block" + (already ? "" : ", V1.5 archived as previousV1_5"));
    }
  }

  // ---------- 2. address + block replacement ----------
  for (const rel of files) {
    if (rel === "deployments/xlayer-196.json") continue;
    let txt = current(rel);
    const orig = txt;
    const hits = {};
    for (const [oldLc, { key, next }] of map) {
      const re = new RegExp(escapeRe(oldLc), "gi");
      txt = txt.replace(re, (found) => {
        hits[key] = (hits[key] || 0) + 1;
        return matchCase(found, next);
      });
    }
    for (const [from, to] of [
      [String(oldBlock), String(depBlock)],
      [underscore(oldBlock), underscore(depBlock)],
    ]) {
      if (from === to) continue;
      const re = new RegExp("(?<![0-9_])" + escapeRe(from) + "(?![0-9_])", "g");
      const n = (txt.match(re) || []).length;
      if (n) {
        txt = txt.replace(re, to);
        hits.deploymentBlock = (hits.deploymentBlock || 0) + n;
      }
    }
    if (txt !== orig) {
      stage(rel, txt);
      changes.push(rel + ": " + Object.entries(hits).map(([k, n]) => k + " x" + n).join(", "));
    }
  }

  // ---------- 2b. LaunchpadToken creation bytecode ----------
  if (tokenCode) {
    for (const rel of CREATION_CODE_FILES) {
      const txt = current(rel);
      if (readConstant(txt, rel) === tokenCode.toLowerCase()) continue;
      stage(rel, replaceConstant(txt, tokenCode, rel));
      changes.push(rel + ": LAUNCHPAD_TOKEN_CREATION_CODE -> " + codeSha256(tokenCode).slice(0, 12));
    }
  }

  // ---------- 3. hidden live e2e test tokens ----------
  if (tokens.length) {
    const rel = "web/lib/config.ts";
    for (const [file, marker, close] of [
      [rel, "export const HIDDEN_EXPLORE_TOKENS", "]);"],
      ["keeper/src/oracle.ts", "export const HIDDEN_TEST_TOKENS", "]);"],
      ["scripts/verify-production.mjs", "const HIDDEN_TEST_TOKENS", "].map("],
    ]) {
      const txt = current(file);
      const start = txt.indexOf(marker);
      const closeAt = txt.indexOf(close, start);
      if (start < 0 || closeAt < 0) fail(marker + " not found in " + file);
      const add = tokens.filter((t) => !txt.slice(start, closeAt).toLowerCase().includes(t.address));
      if (!add.length) continue;
      const end = txt.lastIndexOf("\n", closeAt) + 1; // start of the closing line
      const indent = txt.slice(end, closeAt) + "  ";
      stage(
        file,
        txt.slice(0, end) +
          add.map((t) => indent + '"' + t.address + '", // ' + String(t.symbol).replace(/[^\w.$ -]/g, "") + " (V1.6 live E2E " + String(t.mode).replace(/[^\w.$ -]/g, "") + ")\n").join("") +
          txt.slice(end),
      );
      changes.push(file + ": hid " + add.map((t) => t.symbol).join(", "));
    }
    const nb = current(rel);
    const s2 = nb.indexOf("export const HIDDEN_EXPLORE_TOKENS");
    const size = (nb.slice(s2, nb.indexOf("]);", s2)).match(/"0x[0-9a-fA-F]{40}"/g) || []).length;
    const trel = "web/lib/__tests__/hiddenExploreTokens.test.ts";
    if (fs.existsSync(path.join(repo, trel))) {
      let t = current(trel);
      const re = /(HIDDEN_EXPLORE_TOKENS\.size,\s*)(\d+)(\))/;
      const m = t.match(re);
      if (m && Number(m[2]) !== size) {
        t = t.replace(re, () => m[1] + size + m[3]);
        stage(trel, t);
        changes.push(trel + ": size assertion " + m[2] + " -> " + size);
      }
    }
  }

  // ---------- 4. version labels in fallback comments ----------
  for (const [rel, from, to] of [
    ["keeper/src/config.ts", "Fallback V1.5 deployment (deployments/xlayer-196.json)", "Fallback V1.6 deployment (deployments/xlayer-196.json)"],
    ["keeper/src/abis.ts", "keeper (V1.5 contracts,", "keeper (V1.6 contracts,"],
    ["indexer/README.md", "(V1.4 deployment block;", "(V1.6 deployment block;"],
    ["sdk/README.md", "It targets the V1.4 contracts,", "It targets the V1.6 contracts,"],
    ["sdk/README.md", "Typed ABIs for the deployed V1.4 contracts", "Typed ABIs for the deployed V1.6 contracts"],
  ]) {
    if (!fs.existsSync(path.join(repo, rel))) continue;
    const txt = current(rel);
    if (txt.includes(from)) {
      stage(rel, txt.replace(from, to));
      changes.push(rel + ": label V1.5 -> V1.6");
    }
  }

  // ---------- write ----------
  if (o.dryRun) {
    console.log("\n[v16-migrate] dry run, planned changes:");
  } else {
    for (const [rel, txt] of planned) fs.writeFileSync(path.join(repo, rel), txt);
    console.log("\n[v16-migrate] changes:");
  }
  if (changes.length === 0) console.log("  (none)");
  for (const c of changes) console.log("  - " + c);

  // ---------- 5. audit ----------
  const leftovers = [];
  const newSet = new Set([...map.values()].map((v) => lc(v.next)));
  const olds = [...new Set(Object.values(OLD).map(lc))].filter((a) => !newSet.has(a));
  const auditFiles = [];
  walk(repo, repo, auditFiles, true);
  const docFiles = [];
  for (const e of fs.readdirSync(repo)) if (e.endsWith(".md") && fs.statSync(path.join(repo, e)).isFile()) docFiles.push(e);
  if (fs.existsSync(path.join(repo, "docs"))) {
    for (const e of fs.readdirSync(path.join(repo, "docs"))) if (/\.(md|txt)$/.test(e)) docFiles.push("docs/" + e);
  }
  const docHits = [];
  for (const rel of docFiles) {
    if (HISTORICAL.some((h) => h.test(rel))) continue;
    const txt = fs.readFileSync(path.join(repo, rel), "utf8").toLowerCase();
    const n = olds.reduce((acc, a) => acc + (txt.split(a).length - 1), 0);
    const b = txt.split(String(oldBlock)).length - 1;
    if (n || b) docHits.push(rel + ": " + n + " V1.5 address(es), " + b + " V1.5 deploy-block mention(s)");
  }
  for (const rel of auditFiles) {
    if (rel.startsWith("contracts/") && !rel.startsWith("contracts/script/")) continue;
    const txt = current(rel).toLowerCase();
    for (const a of olds) {
      if (!txt.includes(a)) continue;
      if (rel === "deployments/xlayer-196.json") {
        const m = JSON.parse(current(rel));
        const archived = (JSON.stringify(m.previousV1_5 || {}) + JSON.stringify(m.v15Deployments || {})).toLowerCase();
        const total = txt.split(a).length - 1;
        const inArchive = archived.split(a).length - 1;
        if (total <= inArchive) continue;
      }
      leftovers.push(rel + ": V1.5 address " + a + (rel.startsWith("contracts/") ? " (contracts/, not edited)" : ""));
    }
  }
  if (leftovers.length) {
    console.log("[v16-migrate] AUDIT: leftover V1.5 addresses:");
    for (const l of leftovers) console.log("  ! " + l);
  } else console.log("[v16-migrate] AUDIT: no V1.5 addresses left outside historical files and the V1.5 archives in the manifest");
  if (docHits.length) {
    console.log("[v16-migrate] DOCS (not edited by this script; update by hand, including V1.5 tx hashes and per-contract blocks):");
    for (const l of docHits) console.log("  - " + l);
  }
  const hard = leftovers.filter((l) => !l.includes("(contracts/, not edited)") || o.includeContractsScripts);

  if (!o.test || o.dryRun) process.exit(hard.length ? 1 : 0);
  runTests(repo, hard.length > 0);
}

function runTests(repo, auditFailed) {
  const suites = [
    ["manifests", ".", "node scripts/check-manifests.mjs"],
    ["creation-code", ".", "node scripts/token-creation-code.mjs --check"],
    ["sdk", "sdk", "npm run typecheck && npm test"],
    ["cli", "cli", "npm run typecheck && npm test"],
    ["mcp", "mcp", "npm run typecheck && npm test"],
    ["indexer", "indexer", "npm run typecheck && npm test"],
    ["keeper", "keeper", "npm run typecheck && npm test"],
    ["web-unit", "web", "node --test test/*.test.mjs lib/__tests__/*.test.ts && npx tsc -p tsconfig.json --noEmit"],
  ];
  let failed = auditFailed;
  console.log("\n[v16-migrate] tests:");
  for (const [name, dir, cmd] of suites) {
    const cwd = path.join(repo, dir);
    if (dir !== "." && !fs.existsSync(path.join(cwd, "node_modules"))) {
      console.log("  - " + name + ": SKIPPED (dependencies missing in " + dir + ")");
      continue;
    }
    const r = spawnSync("bash", ["-lc", cmd], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const out = (r.stdout || "") + (r.stderr || "");
    const pass = (out.match(/^\u2139 pass (\d+)/m) || [])[1];
    const failN = (out.match(/^\u2139 fail (\d+)/m) || [])[1];
    console.log("  - " + name + ": " + (r.status === 0 ? "PASS" : "FAIL") + (pass ? " (" + pass + " passed, " + failN + " failed)" : ""));
    if (r.status !== 0) {
      failed = true;
      console.log(
        out
          .split("\n")
          .filter((l) => /not ok|AssertionError|error TS|missing|mismatch/i.test(l))
          .slice(0, 12)
          .map((l) => "      " + l)
          .join("\n"),
      );
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => fail(e && e.stack ? e.stack : String(e)));
