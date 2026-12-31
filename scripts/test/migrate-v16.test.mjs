import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeSha256, deployedCodeContains, readConstant, replaceConstant } from "../token-creation-code.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196.json"), "utf8"));
const NEW_CODE = "0x60a0" + "ab".repeat(400);
const addr = (n) => "0x" + n.toString(16).padStart(40, "7");
const KEYS = ["FeeRouter", "LpLocker", "LaunchpadTokenDeployer", "DirectLaunchFactory", "TaxRouter", "HolderDividendFactory", "HolderDividendPool"];

/** Copy of the tracked files the migration reads (no contract libraries). */
function checkout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "okpad-migrate-"));
  const files = execFileSync("git", ["-C", REPO, "ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n");
  for (const f of files) {
    if (!f || f.startsWith("contracts/lib/") || f.startsWith("web/public/images")) continue;
    const src = path.join(REPO, f);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dir, f));
  }
  return dir;
}
function inputs(dir, extra = {}) {
  const dep = path.join(dir, "v16-deploy.json");
  const contracts = Object.fromEntries(KEYS.map((k, i) => [k, addr(0x1000 + i)]));
  fs.writeFileSync(
    dep,
    JSON.stringify({ version: "1.6.0", chainId: 196, network: "X Layer Mainnet", deploymentBlock: 80_500_001, contracts, deploymentTransactions: [], deployments: {}, launchpadTokenCreationCode: NEW_CODE, ...extra }),
  );
  const e2e = path.join(dir, "e2e.json");
  const launches = [
    { token: addr(0xaa01), symbol: "V16USD", mode: "erc20_usdc_quote", launchTx: "0x" + "1".repeat(64) },
    { token: addr(0xaa02), symbol: "V16DIV", mode: "holder_dividend_auto_okb", launchTx: "0x" + "2".repeat(64) },
    { token: addr(0xaa03), symbol: "V16TAX", mode: "taxed_okb", launchTx: "0x" + "3".repeat(64) },
  ];
  const checks = [{ name: "all launches passed", ok: true }, { name: "net OKB spent is under 0.1", ok: true }];
  const report = {
    chainId: 196, dryRun: false, isLocalFork: false,
    deployment: { version: "1.6.0", contracts: {
      feeRouter: contracts.FeeRouter, locker: contracts.LpLocker, factory: contracts.DirectLaunchFactory,
      taxRouter: contracts.TaxRouter, divFactory: contracts.HolderDividendFactory, tokenDeployer: contracts.LaunchpadTokenDeployer,
    } },
    summary: { result: "PASS", failures: 0, checks: 2, passed: 2, warnings: 0 }, launches, checks,
  };
  fs.writeFileSync(e2e, JSON.stringify(report));
  return { dep, e2e, contracts, launches };
}
const run = (script, args) => spawnSync("node", [script, ...args], { encoding: "utf8" });
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");

test("creation-code constant: replace, hash and on-chain match", () => {
  const src = 'x\nexport const LAUNCHPAD_TOKEN_CREATION_CODE: Hex = "0x' + "11".repeat(200) + '";\ny';
  const next = replaceConstant(src, NEW_CODE.toUpperCase().replace("0X", "0x"));
  assert.equal(readConstant(next), NEW_CODE);
  assert.ok(next.startsWith("x\n") && next.endsWith('";\ny'));
  assert.equal(codeSha256(NEW_CODE).length, 64);
  assert.equal(deployedCodeContains("0x6001" + NEW_CODE.slice(2) + "00", NEW_CODE), true);
  assert.equal(deployedCodeContains("0x6001" + NEW_CODE.slice(2, -2) + "00", NEW_CODE), false);
  assert.throws(() => replaceConstant(src, "0x"), /no usable creation bytecode/);
  assert.throws(() => replaceConstant(src, "0x" + "ab".repeat(200) + "__$lib$__"), /no usable creation bytecode/);
});

test("the repository's creation code matches the suite in the manifest, and a drift is caught", () => {
  const script = path.join(REPO, "scripts/token-creation-code.mjs");
  const ok = run(script, ["--check"]);
  assert.equal(ok.status, 0, ok.stderr);

  const dir = checkout();
  const f = path.join(dir, "sdk/src/vanity.ts");
  fs.writeFileSync(f, replaceConstant(fs.readFileSync(f, "utf8"), NEW_CODE));
  const bad = run(script, ["--check", "--repo", dir]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /sdk\/src\/vanity\.ts.*does not match the deployed suite/);
  const unproven = run(script, ["--write", "--repo", dir]);
  assert.equal(unproven.status, 1);
  assert.match(unproven.stderr, /needs --deployment/);
});

const switched = !/^1\.5/.test(manifest.version) && "the repository is already on V1.6";
test("migration updates every place that must change, once", { skip: switched }, () => {
  const dir = checkout();
  const { dep, e2e, contracts, launches } = inputs(fs.mkdtempSync(path.join(os.tmpdir(), "okpad-migrate-in-")));
  const script = path.join(REPO, "scripts/v16-migrate/migrate-v16.mjs");
  const args = ["--repo", dir, "--deployment", dep, "--e2e", e2e];
  const r = run(script, args);
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const m = JSON.parse(read(dir, "deployments/xlayer-196.json"));
  assert.equal(m.version, "1.6");
  assert.deepEqual(m.previousV1_5.contracts, manifest.contracts);
  assert.equal(m.previousV1_5.deploymentBlock, manifest.deploymentBlock);
  assert.equal(m.launchpadTokenCreationCodeSha256, codeSha256(NEW_CODE));
  assert.equal(m.previousV1_5.launchpadTokenCreationCodeSha256, manifest.launchpadTokenCreationCodeSha256);

  for (const f of ["web/lib/config.ts", "sdk/src/vanity.ts"]) assert.equal(readConstant(read(dir, f)), NEW_CODE, f);
  for (const f of ["web/lib/config.ts", "keeper/src/oracle.ts", "scripts/verify-production.mjs"]) {
    for (const l of launches) assert.ok(read(dir, f).includes(`"${l.token}", // ${l.symbol}`), `${f} hides ${l.symbol}`);
  }
  // The keeper's own test requires both lists to be equal.
  const list = (f, name) => {
    const t = read(dir, f);
    const at = t.indexOf("export const " + name);
    return t.slice(at, t.indexOf("]);", at)).match(/0x[0-9a-f]{40}/g).sort();
  };
  assert.deepEqual(list("keeper/src/oracle.ts", "HIDDEN_TEST_TOKENS"), list("web/lib/config.ts", "HIDDEN_EXPLORE_TOKENS"));
  assert.equal(run("--check", [path.join(dir, "scripts/verify-production.mjs")]).status, 0, "edited script still parses");
  assert.ok(read(dir, "keeper/src/config.ts").toLowerCase().includes(contracts.DirectLaunchFactory));

  assert.equal(run(path.join(dir, "scripts/check-manifests.mjs"), []).status, 0);
  assert.equal(run(path.join(dir, "scripts/token-creation-code.mjs"), ["--check"]).status, 0);

  const again = run(script, args);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /changes:\n {2}\(none\)/);
});

test("after the switch, the same command changes nothing, and tests about V1.5 keep the V1.5 factory", { skip: !switched && "the repository is still on V1.5" }, () => {
  const dir = checkout();
  const args = ["--repo", dir, "--deployment", path.join(REPO, "deployments/xlayer-196-v1-6.json"), "--e2e", path.join(REPO, "docs/live-tests/xlayer-196-v1-6-step10.json")];
  const again = run(path.join(REPO, "scripts/v16-migrate/migrate-v16.mjs"), args);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /changes:\n {2}\(none\)/);
  for (const f of ["web/lib/__tests__/pairCoinsV15.test.ts", "sdk/test/pair-coins.test.mjs"]) {
    assert.ok(read(dir, f).includes(manifest.previousV1_5.contracts.DirectLaunchFactory), f);
  }
});

test("migration refuses a deployment without proven creation code and changes nothing", () => {
  const dir = checkout();
  const { dep } = inputs(fs.mkdtempSync(path.join(os.tmpdir(), "okpad-migrate-in-")), { launchpadTokenCreationCode: null });
  const before = read(dir, "deployments/xlayer-196.json");
  const r = run(path.join(REPO, "scripts/v16-migrate/migrate-v16.mjs"), ["--repo", dir, "--deployment", dep]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no launchpadTokenCreationCode/);
  assert.equal(read(dir, "deployments/xlayer-196.json"), before);
});

test("real migration requires complete mainnet evidence before writing any files", { skip: switched }, () => {
  const dir = checkout();
  const { dep, e2e } = inputs(fs.mkdtempSync(path.join(os.tmpdir(), "okpad-migrate-in-")));
  const script = path.join(REPO, "scripts/v16-migrate/migrate-v16.mjs");
  const args = ["--repo", dir, "--deployment", dep];
  const before = read(dir, "deployments/xlayer-196.json");
  const checkRefused = (extra, message) => {
    const r = run(script, [...args, ...extra]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, message);
    assert.equal(read(dir, "deployments/xlayer-196.json"), before);
  };
  checkRefused([], /requires --e2e/);
  const preview = run(script, [...args, "--dry-run"]);
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.match(preview.stdout, /preview only/);
  assert.equal(read(dir, "deployments/xlayer-196.json"), before);
  const valid = JSON.parse(fs.readFileSync(e2e, "utf8"));
  const cases = [
    [(r) => { r.summary.result = "ERROR"; }, /e2e did not pass/],
    [(r) => { r.summary.failures = undefined; }, /explicit zero failure/],
    [(r) => { r.chainId = 195; }, /chain 196/],
    [(r) => { delete r.isLocalFork; }, /non-fork/],
    [(r) => { r.deployment.version = "1.5"; }, /version does not match/],
    [(r) => { delete r.deployment.contracts.factory; }, /missing a valid DirectLaunchFactory/],
    [(r) => { r.deployment.contracts.factory = addr(1); }, /different DirectLaunchFactory/],
    [(r) => { r.checks[0].ok = false; }, /no failed or unknown/],
    [(r) => { r.summary.passed = 1; }, /summary does not agree/],
    [(r) => { r.checks[1].name = "other check"; }, /final net-spend check/],
    [(r) => { delete r.launches[0].launchTx; }, /without a transaction hash/],
    [(r) => { r.launches.pop(); }, /missing launch mode taxed_okb/],
    [(r) => { r.launches[1].token = r.launches[0].token; }, /duplicate launched tokens/],
  ];
  for (const [mutate, expected] of cases) {
    const report = structuredClone(valid);
    mutate(report);
    fs.writeFileSync(e2e, JSON.stringify(report));
    checkRefused(["--e2e", e2e], expected);
  }
});
