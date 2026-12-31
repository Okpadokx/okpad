// Practice V1.6 migration on a temporary copy, then rerun the suite tests there.
// Uses scripts/v16-migrate/migrate-v16.mjs with --rehearsal and a sample deployment. Nothing is sent anywhere.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../..");
const KEYS = ["FeeRouter", "LpLocker", "LaunchpadTokenDeployer", "DirectLaunchFactory", "TaxRouter", "HolderDividendFactory", "HolderDividendPool"];
const addr = (n) => "0x" + n.toString(16).padStart(40, "7");
const SAMPLE = Object.fromEntries(KEYS.map((k, i) => [k, addr(0x1000 + i)]));

function checkout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "okpad-suites-migrate-"));
  const files = execFileSync("git", ["-C", REPO, "ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n");
  for (const f of files) {
    if (!f || f.startsWith("contracts/lib/") || f.startsWith("web/public/images")) continue;
    const src = path.join(REPO, f);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dir, f));
  }
  // Real installs, so @okpad/sdk resolves to the copy's own sdk rather than this checkout's.
  for (const pkg of ["sdk", "mcp", "cli", "indexer"]) {
    const mods = path.join(REPO, pkg, "node_modules");
    if (fs.existsSync(mods)) fs.cpSync(mods, path.join(dir, pkg, "node_modules"), { recursive: true, verbatimSymlinks: false });
  }
  return dir;
}

function run(cwd, cmd, args, env = {}) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, OKPAD_SKIP_LIVE: "1", OKPAD_SKIP_LIVE_TESTS: "1", ...env } });
}

// Once the repository itself is on V1.6 there is nothing left to practice: the packages' own suite tests cover it.
const switched = !/^1\.5/.test(JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196.json"), "utf8")).version) && "the repository is already on V1.6";
test("after a practice V1.6 migration, sdk, mcp, cli and indexer still serve V1.5 tokens", { timeout: 600_000, skip: switched }, (t) => {
  if (!fs.existsSync(path.join(REPO, "sdk/node_modules"))) return t.skip("sdk dependencies not installed");
  const dir = checkout();
  try {
    const before = JSON.parse(fs.readFileSync(path.join(dir, "deployments/xlayer-196.json"), "utf8"));
    const v15 = String(before.version).startsWith("1.5") ? before : before.previousV1_5;
    const code = fs.readFileSync(path.join(dir, "sdk/src/vanity.ts"), "utf8").match(/LAUNCHPAD_TOKEN_CREATION_CODE[^=]*=\s*"(0x[0-9a-fA-F]+)"/)[1];
    const dep = path.join(dir, "sample-v16-deploy.json");
    fs.writeFileSync(dep, JSON.stringify({ version: "1.6.0", chainId: 196, network: "local sample", deploymentBlock: 80_500_001, contracts: SAMPLE, deploymentTransactions: [], deployments: {}, launchpadTokenCreationCode: code }));
    const mig = run(dir, process.execPath, ["scripts/v16-migrate/migrate-v16.mjs", "--repo", dir, "--deployment", dep, "--rehearsal"]);
    assert.equal(mig.status, 0, mig.stdout + mig.stderr);

    const after = JSON.parse(fs.readFileSync(path.join(dir, "deployments/xlayer-196.json"), "utf8"));
    assert.equal(after.version, "1.6");
    assert.equal(after.contracts.DirectLaunchFactory.toLowerCase(), SAMPLE.DirectLaunchFactory);
    assert.equal(after.previousV1_5.contracts.DirectLaunchFactory.toLowerCase(), v15.contracts.DirectLaunchFactory.toLowerCase());

    // The earlier-suite records survive the migration unchanged.
    for (const rel of ["sdk/src/suites.ts", "indexer/src/suites.ts"]) {
      assert.ok(fs.readFileSync(path.join(dir, rel), "utf8").toLowerCase().includes(v15.contracts.DirectLaunchFactory.toLowerCase()), rel + " keeps the V1.5 factory");
    }
    assert.ok(fs.readFileSync(path.join(dir, "sdk/src/addresses.ts"), "utf8").toLowerCase().includes(SAMPLE.DirectLaunchFactory), "current sdk addresses moved to V1.6");
    const manifests = run(dir, process.execPath, ["scripts/check-manifests.mjs"]);
    assert.equal(manifests.status, 0, manifests.stdout + manifests.stderr);

    for (const pkg of ["sdk", "mcp", "cli", "indexer"]) {
      if (!fs.existsSync(path.join(dir, pkg, "node_modules"))) continue;
      const res = run(path.join(dir, pkg), "npm", ["test"]);
      assert.equal(res.status, 0, pkg + " failed after the practice migration\n" + res.stdout.slice(-6000) + res.stderr.slice(-2000));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
