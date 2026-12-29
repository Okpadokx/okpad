/**
 * Failure and resume behaviour of deploy-v16.mjs, with stand-ins for forge and cast. No chain and no real keys.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const REPO = path.resolve(import.meta.dirname, "../..");
const CODE = "0x60a0" + "cd".repeat(300);
const DEPLOYER = "0x" + "d1".repeat(20);
const NAMES = ["FeeRouter", "LpLocker", "LaunchpadTokenDeployer", "DirectLaunchFactory", "TaxRouter", "HolderDividendFactory"];

const FORGE = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const S = process.env.FAKE_STATE, a = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(S));
const save = () => fs.writeFileSync(S, JSON.stringify(st));
if (a[0] === "build") {
  fs.mkdirSync("out/LaunchpadToken.sol", { recursive: true });
  fs.writeFileSync("out/LaunchpadToken.sol/LaunchpadToken.json", JSON.stringify({ bytecode: { object: st.code } }));
  process.exit(0);
}
if (a[0] !== "script") process.exit(2);
const rel = "DeployMainnet.s.sol/196/run-latest.json", bc = "broadcast/" + rel, cache = "cache/" + rel;
const resume = a.includes("--resume");
st.calls.push({ resume, sawBroadcast: fs.existsSync(bc), sawCache: fs.existsSync(cache) });
if (st.mode === "simulation-fails") { save(); process.exit(1); }
if (st.mode === "fails-without-record") { st.nonce++; save(); process.exit(1); }
if (resume && !(fs.existsSync(bc) && fs.existsSync(cache))) { save(); console.error("missing saved files"); process.exit(1); }
const names = ${JSON.stringify(NAMES)};
const done = st.mode === "stops-midway" ? 2 : names.length;
for (const f of [bc, cache]) fs.mkdirSync(path.dirname(f), { recursive: true });
fs.writeFileSync(cache, JSON.stringify({ transactions: names.map(() => ({ rpc: "http://127.0.0.1:1/SECRET" })) }));
const addr = (i) => "0x" + String(i + 1).repeat(40);
fs.writeFileSync(bc, JSON.stringify({
  transactions: names.map((n, i) => ({ hash: i < done ? "0x" + i : null, transactionType: "CREATE", contractName: n, contractAddress: addr(i) })),
  receipts: names.slice(0, done).map((n, i) => ({ transactionHash: "0x" + i, blockNumber: "0x64", gasUsed: "0x1", effectiveGasPrice: "0x1", status: "0x1" })),
}));
st.nonce = done; save();
process.exit(done === names.length ? 0 : 1);
`;
const CAST = `#!/usr/bin/env node
const a = process.argv.slice(2), st = JSON.parse(require("fs").readFileSync(process.env.FAKE_STATE));
const out = { keccak: "0x" + "0".repeat(24) + "d1".repeat(20), "to-check-sum-address": a[1], "chain-id": "196", balance: "1000000000000000000", "from-wei": "1", nonce: String(st.nonce), code: "0x6001" + st.code.slice(2) };
if (a[0] === "call") {
  if (a[2].startsWith("quoteRoutesLocked")) console.log("true");
  else if (a[2].startsWith("LAUNCH_OBS")) console.log("300");
  else console.log("0x" + "9".repeat(40));
} else console.log(out[a[0]]);
`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "okpad-deploy-test-"));
  const bin = path.join(dir, ".foundry", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "forge"), FORGE, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "cast"), CAST, { mode: 0o755 });
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(repo, "contracts"), { recursive: true });
  fs.mkdirSync(path.join(repo, "scripts"));
  fs.writeFileSync(path.join(repo, "contracts/foundry.toml"), "");
  fs.writeFileSync(path.join(repo, "scripts/check-evm-opcodes.mjs"), "");
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "one");
  const state = path.join(dir, "fake.json");
  const out = path.join(dir, "deploy.json");
  const set = (v) => fs.writeFileSync(state, JSON.stringify({ ...(fs.existsSync(state) ? get() : { nonce: 0, calls: [], code: CODE }), ...v }));
  const get = () => JSON.parse(fs.readFileSync(state, "utf8"));
  const deploy = (...extra) =>
    spawnSync(
      "node",
      [path.join(REPO, "scripts/v16/deploy-v16.mjs"), "--repo", repo, "--commit", "HEAD", "--rpc", "http://127.0.0.1:1", "--out", out, "--broadcast", "--skip-sourcify", ...extra],
      { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, FAKE_STATE: state, XLAYER_DEPLOYER_PRIVATE_KEY: "0x" + "01".repeat(32) } },
    );
  return { dir, out, git, set, get, deploy, stateDir: out + ".broadcast", lock: out + ".lock" };
}
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);

test("a failed simulation leaves nothing behind, so the next run works", () => {
  const t = setup();
  t.set({ mode: "simulation-fails" });
  const a = t.deploy();
  assert.equal(a.status, 1);
  assert.match(a.stderr, /Nothing was sent/);
  assert.equal(fs.existsSync(t.stateDir), false);
  assert.equal(fs.existsSync(t.lock), false);
  t.set({ mode: "ok" });
  const b = t.deploy();
  assert.equal(b.status, 0, b.stderr);
  const dep = JSON.parse(fs.readFileSync(t.out, "utf8"));
  assert.equal(dep.launchpadTokenCreationCode, CODE);
  assert.match(t.deploy().stderr, /Refusing to run twice/);
});

test("killed during simulation: both a fresh run and --resume start over", () => {
  for (const args of [[], ["--resume"]]) {
    const t = setup();
    // What a killed run leaves: a dead lock and a marker, but no broadcast file.
    fs.mkdirSync(t.stateDir);
    fs.writeFileSync(path.join(t.stateDir, "broadcast-started"), JSON.stringify({ nonce: "0", deployer: DEPLOYER }));
    fs.writeFileSync(t.lock, "pid=999999999 started=x\n");
    t.set({ mode: "ok" });
    const r = t.deploy(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /stopped before sending anything/);
    assert.equal(t.get().calls[0].resume, false);
  }
});

test("a broadcast that stops midway is saved privately and only continues with --resume", () => {
  const t = setup();
  t.set({ mode: "stops-midway" });
  const a = t.deploy();
  assert.equal(a.status, 1);
  assert.match(a.stderr, /plus --resume/);
  const cache = path.join(t.stateDir, "cache/DeployMainnet.s.sol/196/run-latest.json");
  assert.equal(mode(t.stateDir), "700");
  assert.equal(mode(cache), "600");
  assert.equal(fs.readFileSync(path.join(t.stateDir, ".gitignore"), "utf8"), "*\n");
  assert.doesNotMatch(a.stdout + a.stderr, /SECRET|0101010101/);

  t.set({ mode: "ok" });
  const fresh = t.deploy();
  assert.equal(fresh.status, 1);
  assert.match(fresh.stderr, /refusing a fresh deployment/);
  assert.equal(t.get().calls.length, 1, "forge must not run");

  t.git("commit", "-q", "--allow-empty", "-m", "two");
  assert.match(t.deploy("--resume").stderr, /same commit as the first attempt/);
  t.git("reset", "-q", "--hard", "HEAD~1");

  fs.writeFileSync(cache, ""); // as left by a kill during a write
  const r = t.deploy("--resume");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Rebuilt Foundry's RPC cache/);
  assert.deepEqual(t.get().calls[1], { resume: true, sawBroadcast: true, sawCache: true });
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(t.out, "utf8")).contracts).length, 7);
  assert.equal(fs.existsSync(path.join(t.stateDir, "cache")), false, "the RPC URL copy is removed after success");
});

test("a cut-off broadcast file is never treated as a fresh start", () => {
  const t = setup();
  t.set({ mode: "stops-midway" });
  t.deploy();
  fs.writeFileSync(path.join(t.stateDir, "broadcast/DeployMainnet.s.sol/196/run-latest.json"), '{"transactions":[');
  t.set({ mode: "ok" });
  assert.match(t.deploy().stderr, /refusing a fresh deployment/);
  assert.match(t.deploy("--resume").stderr, /was cut off/);
  assert.equal(t.get().calls.length, 1);
});

test("without a broadcast file, a changed nonce blocks every new run", () => {
  const t = setup();
  t.set({ mode: "fails-without-record" });
  const a = t.deploy();
  assert.equal(a.status, 1);
  assert.match(a.stderr, /may have been sent/);
  t.set({ mode: "ok" });
  for (const args of [[], ["--resume"]]) assert.match(t.deploy(...args).stderr, /cannot be shown that nothing was sent/);
  assert.equal(t.get().calls.length, 1);
});
