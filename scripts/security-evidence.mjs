#!/usr/bin/env node
/**
 * OKPad internal verification: reproducible security evidence.
 *
 * Usage:
 *   node scripts/security-evidence.mjs                 # non-fork suite + live checks
 *   node scripts/security-evidence.mjs --fork          # also run X Layer fork suites
 *   node scripts/security-evidence.mjs --check-map     # offline: every mapped test exists in source
 *   node scripts/security-evidence.mjs --out <dir>     # output directory (default security-evidence/)
 *   make security-evidence                             # same as the first form
 *   make security-evidence FORK=1                      # same as --fork
 *
 * Records the commit SHA, tool versions, the live source-parity check
 * (scripts/verify-live-mainnet.mjs), keccak256 code hashes of the six live
 * contracts in deployments/xlayer-196.json, Foundry test results, and checks the
 * risk-to-test map in scripts/security-evidence/risk-test-map.json.
 *
 * Writes <out>/evidence.json, <out>/summary.md, <out>/risk-to-test-map.md and raw logs.
 * Exits nonzero if any step fails, any test fails, or any mapped test is missing or did not pass.
 *
 * This is internal verification produced by the project's own tooling.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
if (flag("--help") || flag("-h")) {
  console.log("Usage: node scripts/security-evidence.mjs [--fork] [--check-map] [--out <dir>]");
  process.exit(0);
}
const RUN_FORK = flag("--fork");
const CHECK_MAP_ONLY = flag("--check-map");
const OUT_DIR = path.resolve(repoRoot, opt("--out", process.env.SECURITY_EVIDENCE_DIR || "security-evidence"));
const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const MANIFEST = "deployments/xlayer-196.json";
const MAP_FILE = "scripts/security-evidence/risk-test-map.json";
const PARITY_SCRIPT = "scripts/verify-live-mainnet.mjs";

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.error("[FAIL] " + msg);
};
const ok = (msg) => console.log("[OK] " + msg);

function run(cmd, cmdArgs, opts = {}) {
  const started = Date.now();
  const res = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd || repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...(opts.env || {}) },
  });
  return {
    command: [cmd, ...cmdArgs].join(" "),
    exitCode: res.status,
    error: res.error ? String(res.error.message) : null,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    durationMs: Date.now() - started,
  };
}

const sha256File = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const rel = (p) => path.relative(repoRoot, p) || ".";

// ---------- test discovery ----------
function listSolFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSolFiles(p));
    else if (entry.name.endsWith(".sol")) out.push(p);
  }
  return out;
}

/** Map of test function name -> [{ file, isV2, isFork }] from contracts/test sources. */
function discoverTests() {
  const testRoot = path.join(repoRoot, "contracts", "test");
  const found = new Map();
  for (const file of listSolFiles(testRoot)) {
    const r = path.relative(path.join(repoRoot, "contracts"), file).split(path.sep).join("/");
    if (!r.endsWith(".t.sol")) continue;
    const src = fs.readFileSync(file, "utf8");
    const isV2 = r.startsWith("test/v2/");
    // Foundry's "*Fork*" path filter also matches the *LiveForkVerification files.
    const isFork = path.basename(r).includes("Fork");
    for (const m of src.matchAll(/function\s+((?:test|invariant)[A-Za-z0-9_]*)\s*\(/g)) {
      if (!found.has(m[1])) found.set(m[1], []);
      found.get(m[1]).push({ file: r, isV2, isFork });
    }
  }
  return found;
}

// ---------- risk map ----------
function loadMap() {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, MAP_FILE), "utf8"));
}

function checkMapAgainstSource(map, discovered) {
  const problems = [];
  const ids = new Set();
  for (const risk of map.risks) {
    if (ids.has(risk.id)) problems.push("duplicate risk id " + risk.id);
    ids.add(risk.id);
    if (!["covered", "partial", "untested"].includes(risk.coverage)) {
      problems.push(risk.id + ": unknown coverage '" + risk.coverage + "'");
    }
    if (risk.coverage === "untested" && risk.tests.length > 0) {
      problems.push(risk.id + ": marked untested but lists tests");
    }
    if (risk.coverage !== "untested" && risk.tests.length === 0) {
      problems.push(risk.id + ": marked " + risk.coverage + " but lists no tests");
    }
    for (const t of risk.tests) {
      if (t.suite !== "non-fork" && t.suite !== "fork") {
        problems.push(risk.id + ": mapped test " + t.name + " has unknown suite '" + t.suite + "'");
        continue;
      }
      const hits = discovered.get(t.name) || [];
      const inSuite = hits.filter((h) => !h.isV2 && (t.suite === "fork" ? h.isFork : !h.isFork));
      if (hits.length === 0) problems.push(risk.id + ": mapped test " + t.name + " not found in contracts/test");
      else if (inSuite.length === 0) {
        problems.push(
          risk.id + ": mapped test " + t.name + " not found in the " + t.suite + " suite (found in " + hits.map((h) => h.file).join(", ") + ")",
        );
      }
    }
  }
  return problems;
}

// ---------- forge results (JUnit XML lists every invariant; forge --json lists only one per contract) ----------
function decodeXml(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

function collectResults(xml) {
  const results = [];
  const suiteRe = /<testsuite name="([^"]*)"[^>]*>([\s\S]*?)<\/testsuite>/g;
  for (const sm of xml.matchAll(suiteRe)) {
    const [file, contract] = decodeXml(sm[1]).split(":");
    const caseRe = /<testcase name="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/testcase>)/g;
    for (const cm of sm[2].matchAll(caseRe)) {
      const sig = decodeXml(cm[1]);
      const body = cm[3] || "";
      let status = "Success";
      let reason = null;
      const f = body.match(/<(failure|error)(?: message="([^"]*)")?/);
      if (f) {
        status = "Failure";
        reason = f[2] ? decodeXml(f[2]) : f[1];
      } else if (/<skipped/.test(body)) {
        status = "Skipped";
      }
      results.push({
        file,
        contract,
        signature: sig,
        name: sig.replace(/\(.*$/, ""),
        kind: sig.startsWith("invariant") ? "Invariant" : sig.startsWith("testFuzz") ? "Fuzz" : "Unit",
        status,
        reason,
      });
    }
  }
  results.sort((a, b) => (a.file + a.contract + a.signature).localeCompare(b.file + b.contract + b.signature));
  return results;
}

function countStatuses(results) {
  const c = { total: results.length, passed: 0, failed: 0, skipped: 0, other: 0 };
  for (const r of results) {
    if (r.status === "Success") c.passed++;
    else if (r.status === "Failure") c.failed++;
    else if (r.status === "Skipped") c.skipped++;
    else c.other++;
  }
  return c;
}

// forge --summary counts each invariant suite once, while JUnit lists every invariant
// property as its own testcase. Collapse invariant properties per suite so the published
// counts match `forge test --summary`.
function countForgeTests(results) {
  const units = [];
  const invariantSuites = new Map();
  for (const r of results) {
    if (r.kind !== "Invariant") {
      units.push(r);
      continue;
    }
    const key = r.file + ":" + r.contract;
    if (!invariantSuites.has(key)) invariantSuites.set(key, []);
    invariantSuites.get(key).push(r);
  }
  for (const items of invariantSuites.values()) {
    let status = "Success";
    if (items.some((i) => i.status === "Failure")) status = "Failure";
    else if (items.every((i) => i.status === "Skipped")) status = "Skipped";
    units.push({ status });
  }
  const counts = countStatuses(units);
  counts.invariantProperties = results.filter((r) => r.kind === "Invariant").length;
  counts.counting = "Matches forge --summary: each invariant suite counts as one test";
  return counts;
}

function runForgeSuite(label, forgeArgs, logName) {
  console.log("\n== " + label + ": forge " + forgeArgs.join(" "));
  const res = run("forge", [...forgeArgs, "--junit"], { cwd: path.join(repoRoot, "contracts") });
  fs.writeFileSync(path.join(OUT_DIR, logName + ".junit.xml"), res.stdout);
  fs.writeFileSync(path.join(OUT_DIR, logName + ".stderr.log"), res.stderr);
  let results = [];
  try {
    results = collectResults(res.stdout);
  } catch (e) {
    fail(label + ": could not parse forge JUnit output (" + e.message + ")");
  }
  const counts = countForgeTests(results);
  if (res.exitCode !== 0) fail(label + ": forge exited with " + res.exitCode + (res.error ? " (" + res.error + ")" : ""));
  if (counts.failed > 0) fail(label + ": " + counts.failed + " test(s) failed");
  if (results.length === 0) fail(label + ": no tests ran");
  console.log(
    label + ": " + counts.passed + " passed, " + counts.failed + " failed, " + counts.skipped + " skipped (" + counts.total + " total) in " + (res.durationMs / 1000).toFixed(1) + "s",
  );
  return {
    command: "cd contracts && forge " + [...forgeArgs, "--junit"].join(" "),
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    counts,
    results,
  };
}

// ---------- on-chain ----------
let rpcId = 1;
async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  if (!res.ok) throw new Error("RPC HTTP " + res.status);
  const body = await res.json();
  if (body.error) throw new Error("RPC error (" + method + "): " + body.error.message);
  return body.result;
}

async function recordCodeHashes(manifest) {
  const blockHex = await rpc("eth_blockNumber", []);
  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  const out = {
    rpcUrl: RPC_URL,
    chainId,
    blockNumber: Number(BigInt(blockHex)),
    hashAlgorithm: "keccak256 of runtime bytecode (eth_getCode)",
    contracts: [],
  };
  if (chainId !== manifest.chainId) fail("code hashes: RPC chain id " + chainId + " != manifest chain id " + manifest.chainId);
  for (const [name, address] of Object.entries(manifest.contracts)) {
    const code = await rpc("eth_getCode", [address, blockHex]);
    const bytes = (code.length - 2) / 2;
    if (bytes <= 0) {
      fail("code hashes: no bytecode at " + name + " (" + address + ")");
      out.contracts.push({ name, address, runtimeBytes: 0, keccak256: null });
      continue;
    }
    const k = run("cast", ["keccak", code]);
    const hash = k.stdout.trim();
    if (k.exitCode !== 0 || !/^0x[0-9a-fA-F]{64}$/.test(hash)) fail("code hashes: cast keccak failed for " + name);
    out.contracts.push({ name, address, runtimeBytes: bytes, keccak256: hash });
    console.log("[OK] " + name + " " + address + " " + bytes + " bytes keccak256 " + hash);
  }
  if (out.contracts.length !== 6) fail("code hashes: expected 6 contracts in manifest, found " + out.contracts.length);
  return out;
}

// ---------- markdown ----------
function mdEscape(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function statusOfMapped(t, executed) {
  const hits = executed.get(t.name);
  if (t.suite === "fork" && !RUN_FORK) return "not run (needs --fork)";
  if (!hits || hits.length === 0) return "missing";
  if (hits.every((h) => h.status === "Success")) return "passed";
  return hits.map((h) => h.status.toLowerCase()).join(", ");
}

function writeRiskDoc(map, executed, meta) {
  const lines = [];
  lines.push("# " + (map.title || "OKPad risk-to-test map (internal verification)"), "");
  lines.push(
    "Generated by `node scripts/security-evidence.mjs` from [`" + MAP_FILE + "`](../" + MAP_FILE + ") and [`" + map.source + "`](../" + map.source + "). Do not edit by hand.",
    "",
  );
  lines.push(
    "This page maps each item in the threat model to existing Foundry tests and shows whether those tests passed in this run. It records internal verification only.",
    "",
  );
  lines.push("- Commit: `" + meta.commit + "`" + (meta.dirty ? " (working tree had uncommitted changes)" : ""));
  lines.push("- Fork suites: " + (RUN_FORK ? "run" : "not run (use `--fork`)"));
  lines.push("- Scope: " + map.scope, "");
  lines.push(
    "Coverage labels: **covered** = tests exercise the mitigation or guarantee; **partial** = tests exercise part of it, see note; **untested** = no existing test exercises it directly.",
    "",
  );

  const tally = { covered: 0, partial: 0, untested: 0 };
  for (const r of map.risks) tally[r.coverage]++;
  lines.push("| Coverage | Items |", "| --- | --- |");
  for (const k of ["covered", "partial", "untested"]) lines.push("| " + k + " | " + tally[k] + " |");
  lines.push("");

  let section = null;
  for (const r of map.risks) {
    if (r.section !== section) {
      if (section !== null) lines.push("");
      section = r.section;
      lines.push("## " + section, "");
      lines.push("| ID | Item | Coverage | Mapped tests | Result in this run | Note |");
      lines.push("| --- | --- | --- | --- | --- | --- |");
    }
    const tests = r.tests.length ? r.tests.map((t) => "`" + t.name + "` (" + t.suite + ")").join("<br>") : "none";
    const results = r.tests.length ? r.tests.map((t) => statusOfMapped(t, executed)).join("<br>") : "n/a";
    lines.push(
      "| " + r.id + " | " + mdEscape(r.item) + " | " + r.coverage + " | " + tests + " | " + results + " | " + mdEscape(r.note) + " |",
    );
  }
  lines.push("");

  const gaps = map.risks.filter((r) => r.coverage !== "covered");
  lines.push("## Gaps", "");
  if (gaps.length === 0) lines.push("None recorded.", "");
  for (const g of gaps) lines.push("- **" + g.id + " " + g.item + "** (" + g.coverage + "): " + (g.note || "no note"));
  lines.push("");
  const p = path.join(OUT_DIR, "risk-to-test-map.md");
  fs.writeFileSync(p, lines.join("\n"));
  return { path: p, tally };
}

// ---------- main ----------
async function main() {
  const started = Date.now();
  const discovered = discoverTests();
  const map = loadMap();
  const mapProblems = checkMapAgainstSource(map, discovered);

  if (CHECK_MAP_ONLY) {
    for (const p of mapProblems) fail(p);
    const refs = map.risks.reduce((n, r) => n + r.tests.length, 0);
    if (mapProblems.length === 0) ok("risk map: all " + refs + " mapped test references exist in contracts/test (" + map.risks.length + " items)");
    process.exit(failures.length ? 1 : 0);
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const commit = run("git", ["rev-parse", "HEAD"]).stdout.trim();
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  const dirtyFiles = run("git", ["status", "--porcelain"]).stdout.trim();
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, MANIFEST), "utf8"));

  const tools = {
    node: process.version,
    forge: run("forge", ["--version"]).stdout.trim().split("\n")[0] || null,
    cast: run("cast", ["--version"]).stdout.trim().split("\n")[0] || null,
    git: run("git", ["--version"]).stdout.trim() || null,
    solc: null,
  };
  const solcMatch = fs.readFileSync(path.join(repoRoot, "contracts", "foundry.toml"), "utf8").match(/solc_version\s*=\s*"([^"]+)"/);
  tools.solc = solcMatch ? solcMatch[1] + " (contracts/foundry.toml)" : null;

  console.log("OKPad internal verification: security evidence");
  console.log("commit " + commit + " on " + branch + (dirtyFiles ? " (dirty)" : ""));

  for (const p of mapProblems) fail("risk map: " + p);
  if (mapProblems.length === 0) ok("risk map: every mapped test exists in contracts/test");

  // Live source parity
  console.log("\n== Live source parity: node " + PARITY_SCRIPT);
  const parity = run("node", [PARITY_SCRIPT]);
  fs.writeFileSync(path.join(OUT_DIR, "live-source-parity.log"), parity.stdout + parity.stderr);
  const parityPassed = parity.exitCode === 0 && /verification PASSED/.test(parity.stdout);
  if (parityPassed) ok("live source parity passed");
  else fail("live source parity failed (exit " + parity.exitCode + ")");

  // Code hashes
  console.log("\n== On-chain code hashes (" + MANIFEST + ")");
  let codeHashes = null;
  try {
    codeHashes = await recordCodeHashes(manifest);
    fs.writeFileSync(path.join(OUT_DIR, "code-hashes.json"), JSON.stringify(codeHashes, null, 2) + "\n");
  } catch (e) {
    fail("code hashes: " + e.message);
  }

  // Tests
  const build = run("forge", ["build"], { cwd: path.join(repoRoot, "contracts") });
  if (build.exitCode !== 0) fail("forge build failed");
  const nonFork = runForgeSuite("Non-fork suite", ["test", "--no-match-path", "*Fork*"], "forge-non-fork");
  const fork = RUN_FORK ? runForgeSuite("Fork suites", ["test", "--match-path", "*Fork*", "--fork-url", RPC_URL, "--hardfork", "cancun"], "forge-fork") : null;

  // Map verification against executed results
  const executed = new Map();
  for (const r of [...nonFork.results, ...(fork ? fork.results : [])]) {
    if (!executed.has(r.name)) executed.set(r.name, []);
    executed.get(r.name).push(r);
  }
  const riskResults = [];
  for (const risk of map.risks) {
    const tests = risk.tests.map((t) => {
      const status = statusOfMapped(t, executed);
      const hits = discovered.get(t.name) || [];
      if (status !== "passed" && !status.startsWith("not run")) {
        fail("risk map: " + risk.id + " mapped test " + t.name + " " + status);
      }
      return { ...t, files: hits.map((h) => h.file), status };
    });
    riskResults.push({ id: risk.id, section: risk.section, item: risk.item, coverage: risk.coverage, note: risk.note, tests });
  }
  const mappedTotal = riskResults.reduce((n, r) => n + r.tests.length, 0);
  const mappedPassed = riskResults.reduce((n, r) => n + r.tests.filter((t) => t.status === "passed").length, 0);
  const mappedNotRun = riskResults.reduce((n, r) => n + r.tests.filter((t) => t.status.startsWith("not run")).length, 0);
  console.log(
    "\nrisk map: " + mappedPassed + "/" + mappedTotal + " mapped test references passed" + (mappedNotRun ? ", " + mappedNotRun + " not run (fork)" : ""),
  );

  const coverageTally = { covered: 0, partial: 0, untested: 0 };
  for (const r of map.risks) coverageTally[r.coverage]++;

  writeRiskDoc(map, executed, { commit, dirty: Boolean(dirtyFiles) });

  const evidence = {
    schema: "okpad.security-evidence/1",
    description: "OKPad internal verification evidence. Generated by scripts/security-evidence.mjs.",
    generatedAt: new Date().toISOString(),
    git: { commit, branch, dirty: Boolean(dirtyFiles), dirtyFiles: dirtyFiles ? dirtyFiles.split("\n") : [] },
    tools,
    manifest: {
      path: MANIFEST,
      sha256: sha256File(path.join(repoRoot, MANIFEST)),
      version: manifest.version,
      chainId: manifest.chainId,
      contracts: manifest.contracts,
    },
    liveSourceParity: {
      command: "node " + PARITY_SCRIPT,
      exitCode: parity.exitCode,
      passed: parityPassed,
      durationMs: parity.durationMs,
      log: "live-source-parity.log",
    },
    codeHashes,
    tests: {
      nonFork: {
        command: nonFork.command,
        exitCode: nonFork.exitCode,
        durationMs: nonFork.durationMs,
        counts: nonFork.counts,
        results: nonFork.results,
      },
      fork: fork
        ? { ran: true, command: fork.command, exitCode: fork.exitCode, durationMs: fork.durationMs, counts: fork.counts, results: fork.results }
        : { ran: false, note: "Fork suites not run. Re-run with --fork." },
    },
    riskMap: {
      path: MAP_FILE,
      sha256: sha256File(path.join(repoRoot, MAP_FILE)),
      source: map.source,
      items: map.risks.length,
      coverage: coverageTally,
      mappedTestReferences: mappedTotal,
      mappedTestReferencesPassed: mappedPassed,
      mappedTestReferencesNotRun: mappedNotRun,
      risks: riskResults,
    },
  };

  const summary = [];
  summary.push("# OKPad security evidence (internal verification)", "");
  summary.push("Generated by `node scripts/security-evidence.mjs" + (RUN_FORK ? " --fork" : "") + "`.", "");
  summary.push("| Field | Value |", "| --- | --- |");
  summary.push("| Commit | `" + commit + "` |");
  summary.push("| Branch | `" + branch + "` |");
  summary.push("| Working tree | " + (dirtyFiles ? "uncommitted changes present" : "clean") + " |");
  summary.push("| Generated at (UTC) | " + evidence.generatedAt + " |");
  summary.push("| Manifest | `" + MANIFEST + "` (version " + manifest.version + ", chain " + manifest.chainId + ") |");
  summary.push("| Tools | " + mdEscape([tools.forge, tools.cast, "node " + tools.node, "solc " + tools.solc].join("; ")) + " |");
  summary.push("");
  summary.push("## Checks", "", "| Check | Result |", "| --- | --- |");
  summary.push("| Live source parity (`" + PARITY_SCRIPT + "`) | " + (parityPassed ? "passed" : "FAILED") + " |");
  summary.push(
    "| On-chain code hashes recorded | " + (codeHashes ? codeHashes.contracts.length + " contracts at block " + codeHashes.blockNumber : "FAILED") + " |",
  );
  summary.push(
    "| Non-fork contract tests | " + nonFork.counts.passed + " passed, " + nonFork.counts.failed + " failed, " + nonFork.counts.skipped + " skipped |",
  );
  summary.push(
    "| Fork tests | " + (fork ? fork.counts.passed + " passed, " + fork.counts.failed + " failed, " + fork.counts.skipped + " skipped" : "not run (use `--fork`)") + " |",
  );
  summary.push(
    "| Risk map | " + mappedPassed + "/" + mappedTotal + " mapped test references passed" + (mappedNotRun ? ", " + mappedNotRun + " not run" : "") + " |",
  );
  summary.push("");
  if (codeHashes) {
    summary.push("## On-chain runtime code hashes", "", "keccak256 of runtime bytecode at block " + codeHashes.blockNumber + ".", "");
    summary.push("| Contract | Address | Bytes | keccak256 |", "| --- | --- | --- | --- |");
    for (const c of codeHashes.contracts) {
      summary.push("| " + c.name + " | `" + c.address + "` | " + c.runtimeBytes + " | `" + c.keccak256 + "` |");
    }
    summary.push("");
  }
  summary.push("## Risk coverage (from " + map.source + ")", "", "| Coverage | Items |", "| --- | --- |");
  for (const k of ["covered", "partial", "untested"]) summary.push("| " + k + " | " + coverageTally[k] + " |");
  summary.push("", "Details: [risk-to-test-map.md](./risk-to-test-map.md).", "");
  const gaps = map.risks.filter((r) => r.coverage !== "covered");
  if (gaps.length) {
    summary.push("Items not fully covered by tests:", "");
    for (const g of gaps) summary.push("- " + g.id + " " + g.item + " (" + g.coverage + ")");
    summary.push("");
  }

  fs.writeFileSync(path.join(OUT_DIR, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");

  const artifacts = fs.readdirSync(OUT_DIR).filter((f) => f !== "summary.md").sort();
  summary.push("## Artifacts (SHA-256)", "", "| File | SHA-256 |", "| --- | --- |");
  const artifactHashes = [];
  for (const f of artifacts) {
    const h = sha256File(path.join(OUT_DIR, f));
    artifactHashes.push({ file: f, sha256: h });
    summary.push("| `" + f + "` | `" + h + "` |");
  }
  summary.push("");
  summary.push("## Overall", "");
  summary.push(failures.length === 0 ? "PASSED" : "FAILED", "");
  for (const f of failures) summary.push("- " + f);
  if (failures.length) summary.push("");
  summary.push("Runtime: " + ((Date.now() - started) / 1000).toFixed(1) + "s", "");
  fs.writeFileSync(path.join(OUT_DIR, "summary.md"), summary.join("\n"));

  console.log("\nArtifacts written to " + rel(OUT_DIR) + "/");
  for (const a of artifactHashes) console.log("  " + a.sha256 + "  " + a.file);
  console.log("Runtime " + ((Date.now() - started) / 1000).toFixed(1) + "s");
  if (failures.length) {
    console.error("\nSecurity evidence FAILED (" + failures.length + " problem(s)).");
    process.exit(1);
  }
  console.log("\nSecurity evidence PASSED.");
}

main().catch((e) => {
  console.error("[FAIL] " + (e && e.stack ? e.stack : e));
  process.exit(1);
});
