import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { laterStatePath, planKeeperRuns, runSuitesSequentially, type SuiteOutcome } from "../src/deployments.js";

const keeperRoot = resolve(import.meta.dirname, "..", "..");
const repoRoot = resolve(keeperRoot, "..");
const workflow = readFileSync(join(repoRoot, ".github", "workflows", "dividend-keeper.yml"), "utf8");
const EXPR = "$" + "{{";
// Compiled by tsconfig.test.json before node --test runs (CI runs npm test before npm run build).
const built = resolve(import.meta.dirname, "..", "src", "deployments.js");

/** Returns the YAML block of one named step (from its "- name:" line to the next step). */
function stepBlock(name: string): string {
  const start = workflow.indexOf("- name: " + name);
  assert.notEqual(start, -1, "step not found: " + name);
  const next = workflow.indexOf("\n      - name:", start + 1);
  return workflow.slice(start, next === -1 ? undefined : next);
}

test("workflow: alert webhook and heartbeat secrets are on the Run keeper step, not the guard step", () => {
  const guard = stepBlock("Check keeper secret");
  const run = stepBlock("Run keeper (single tick)");
  for (const name of ["KEEPER_ALERT_WEBHOOK_URL", "KEEPER_HEARTBEAT_URL"]) {
    assert.ok(run.includes(name + ": " + EXPR + " secrets." + name + " }}"), name + " must be set on the Run keeper step");
    assert.ok(!guard.includes(name), name + " must not be on the Check keeper secret step");
  }
  assert.ok(run.includes("OKPAD_KEEPER_PRIVATE_KEY: " + EXPR + " secrets.OKPAD_KEEPER_PRIVATE_KEY }}"));
  assert.ok(!run.includes("GITHUB_TOKEN"), "GITHUB_TOKEN must stay out of the keeper run step");
});

test("workflow: keeper job uses the keeper environment and runs deployments through the sequential planner", () => {
  assert.match(workflow, /^    environment: keeper$/m);
  const run = stepBlock("Run keeper (single tick)");
  assert.ok(run.includes("node dist/deployments.js run --once\n"));
  assert.ok(run.includes("node dist/deployments.js run --once --execute"));
  assert.ok(!run.includes("node dist/cli.js"), "run step must go through dist/deployments.js");
  assert.match(workflow, /^  cancel-in-progress: false$/m);
  assert.match(workflow, /^  group: dividend-keeper-xlayer-196$/m);
});

const v15 = JSON.parse(readFileSync(join(repoRoot, "deployments", "xlayer-196.json"), "utf8"));

function migratedManifest() {
  // Shape written by scripts/v16-migrate/migrate-v16.mjs: current = V1.6, V1.5 archived as previousV1_5.
  return {
    ...v15,
    version: "1.6",
    deploymentBlock: 80000000,
    contracts: {
      ...v15.contracts,
      DirectLaunchFactory: "0x1111111111111111111111111111111111111111",
      LpLocker: "0x2222222222222222222222222222222222222222",
      FeeRouter: "0x3333333333333333333333333333333333333333",
      HolderDividendFactory: "0x4444444444444444444444444444444444444444",
      TaxRouter: "0x5555555555555555555555555555555555555555",
    },
    previousV1_5: {
      version: v15.version,
      deployedAt: v15.deployedAt,
      deploymentBlock: v15.deploymentBlock,
      contracts: { ...v15.contracts },
    },
  };
}

function writeManifest(data: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "keeper-deployments-"));
  const p = join(dir, "xlayer-196.json");
  writeFileSync(p, JSON.stringify(data));
  return p;
}

test("plan: only V1.5 deployed gives one run with no overrides and the existing state file", () => {
  assert.equal(v15.previousV1_5, undefined);
  const plan = planKeeperRuns({
    KEEPER_DEPLOYMENT_PATH: join(repoRoot, "deployments", "xlayer-196.json"),
    KEEPER_STATE_PATH: "keeper-data/state.json",
  });
  assert.deepEqual(plan, [{ label: "current", env: {}, statePath: "keeper-data/state.json" }]);
});

test("plan: migrated manifest runs V1.5 first (existing state.json) then V1.6 (own state file)", () => {
  const plan = planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: writeManifest(migratedManifest()), KEEPER_STATE_PATH: "keeper-data/state.json" });
  assert.equal(plan.length, 2);
  assert.equal(plan[0]!.label, "v1.5");
  assert.equal(plan[0]!.statePath, "keeper-data/state.json");
  assert.equal(plan[0]!.env.KEEPER_FACTORY, v15.contracts.DirectLaunchFactory);
  assert.equal(plan[0]!.env.KEEPER_DIVIDEND_FACTORY, v15.contracts.HolderDividendFactory);
  assert.equal(plan[0]!.env.KEEPER_LP_LOCKER, v15.contracts.LpLocker);
  assert.equal(plan[0]!.env.KEEPER_FEE_ROUTER, v15.contracts.FeeRouter);
  assert.equal(plan[0]!.env.KEEPER_START_BLOCK, String(v15.deploymentBlock));
  assert.equal(plan[0]!.env.KEEPER_STATE_PATH, "keeper-data/state.json");
  assert.equal(plan[1]!.label, "v1.6");
  assert.equal(plan[1]!.statePath, "keeper-data/state-v1.6.json");
  assert.equal(plan[1]!.env.KEEPER_FACTORY, "0x1111111111111111111111111111111111111111");
  assert.equal(plan[1]!.env.KEEPER_START_BLOCK, "80000000");
  assert.equal(plan[1]!.env.KEEPER_STATE_PATH, "keeper-data/state-v1.6.json");
  assert.equal(laterStatePath("keeper-data/state.json", "1.6"), "keeper-data/state-v1.6.json");
});

test("plan: a previousV1_5 record with the same factory as current stays a single run", () => {
  const m = migratedManifest();
  m.contracts.DirectLaunchFactory = v15.contracts.DirectLaunchFactory;
  const plan = planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: writeManifest(m) });
  assert.equal(plan.length, 1);
});

test("plan: incomplete previousV1_5 fails loudly instead of silently dropping V1.5", () => {
  const m = migratedManifest();
  delete m.previousV1_5.contracts.HolderDividendFactory;
  assert.throws(() => planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: writeManifest(m) }), /previousV1_5/);
});

test("sequential: the second deployment starts only after the first has finished, and failures propagate", async () => {
  const events: string[] = [];
  let active = 0;
  const plan = planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: writeManifest(migratedManifest()), KEEPER_STATE_PATH: "keeper-data/state.json" });
  const outcomes = await runSuitesSequentially(
    plan,
    { BASE: "1" },
    async (run, env) => {
      active++;
      assert.equal(active, 1, "runs must never overlap");
      events.push("start " + run.label + " " + env.KEEPER_STATE_PATH + " base=" + env.BASE);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      events.push("end " + run.label);
      const failed = run.label === "v1.5";
      return { label: run.label, statePath: run.statePath, status: failed ? "failed" : "ok", exitCode: failed ? 3 : 0, signal: null, durationMs: 5 } satisfies SuiteOutcome;
    },
    () => {},
  );
  assert.deepEqual(events, [
    "start v1.5 keeper-data/state.json base=1",
    "end v1.5",
    "start v1.6 keeper-data/state-v1.6.json base=1",
    "end v1.6",
  ]);
  assert.deepEqual(outcomes.map((o) => o.status), ["failed", "ok"]);
});

/**
 * Runs the compiled deployments.js with a stub cli.js that records start/end times,
 * pid, args and the deployment env, and exits 4 when asked (STUB_FAIL_FACTORY).
 */
function runEntrypoint(manifest: unknown, extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-entry-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  copyFileSync(built, join(dir, "dist", "deployments.js"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    [
      'import { appendFileSync } from "node:fs";',
      "const e = process.env;",
      "const rec = (phase) => appendFileSync(e.STUB_LOG, JSON.stringify({ phase, t: Date.now(), pid: process.pid, args: process.argv.slice(2), factory: e.KEEPER_FACTORY ?? null, state: e.KEEPER_STATE_PATH ?? null, start: e.KEEPER_START_BLOCK ?? null }) + \"\\n\");",
      'rec("start");',
      "const end = Date.now() + 300; while (Date.now() < end) {}",
      'rec("end");',
      "process.exit(e.STUB_FAIL_FACTORY && e.STUB_FAIL_FACTORY === e.KEEPER_FACTORY ? 4 : 0);",
    ].join("\n"),
  );
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const log = join(dir, "log.txt");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    KEEPER_DEPLOYMENT_PATH: manifestPath,
    KEEPER_STATE_PATH: "keeper-data/state.json",
    STUB_LOG: log,
    ...extraEnv,
  };
  const r = spawnSync(process.execPath, [join(dir, "dist", "deployments.js"), "run", "--once"], { env, encoding: "utf8" });
  const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { status: r.status, lines, stderr: r.stderr };
}

test("entrypoint: V1.5-only manifest starts exactly one keeper process with the unchanged env and state path", () => {
  assert.ok(existsSync(built), "compiled deployments.js missing");
  const { status, lines } = runEntrypoint(v15);
  assert.equal(status, 0);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].args, ["run", "--once"]);
  assert.equal(lines[0].factory, null, "no KEEPER_FACTORY override for the single V1.5 run");
  assert.equal(lines[0].state, "keeper-data/state.json");
});

test("entrypoint: migrated manifest runs V1.5 then V1.6 as separate processes that never overlap", () => {
  const { status, lines } = runEntrypoint(migratedManifest());
  assert.equal(status, 0);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.map((l) => l.phase), ["start", "end", "start", "end"]);
  assert.notEqual(lines[0].pid, lines[2].pid);
  assert.equal(lines[0].factory, v15.contracts.DirectLaunchFactory);
  assert.equal(lines[0].state, "keeper-data/state.json");
  assert.equal(lines[0].start, String(v15.deploymentBlock));
  assert.equal(lines[2].factory, "0x1111111111111111111111111111111111111111");
  assert.equal(lines[2].state, "keeper-data/state-v1.6.json");
  assert.ok(lines[2].t >= lines[1].t, "V1.6 must start only after V1.5 ended");
  assert.deepEqual(lines[2].args, ["run", "--once"]);
});

test("entrypoint: a failed V1.5 run does not skip V1.6, and the job still exits non-zero", () => {
  const { status, lines } = runEntrypoint(migratedManifest(), { STUB_FAIL_FACTORY: v15.contracts.DirectLaunchFactory });
  assert.equal(status, 4);
  assert.equal(lines.length, 4);
  assert.equal(lines[2].state, "keeper-data/state-v1.6.json");
});

// ---- Always-on host, per-suite timeouts and the shared heartbeat ----

const dockerfile = readFileSync(join(keeperRoot, "Dockerfile"), "utf8");

test("docker: the always-on host starts the same dual-suite runner as the scheduled workflow", () => {
  const cmd = dockerfile.split("\n").find((l) => l.startsWith("CMD "));
  assert.ok(cmd, "Dockerfile CMD missing");
  assert.ok(cmd!.includes("dist/deployments.js"), "Docker host must run dist/deployments.js");
  assert.ok(cmd!.includes("--daemon"));
  assert.ok(!cmd!.includes("dist/cli.js"), "Docker host must not start a single-suite daemon");
  const run = stepBlock("Run keeper (single tick)");
  assert.ok(run.includes("node dist/deployments.js run --once --execute"));
});

interface StubOptions {
  args?: string[];
  env?: Record<string, string>;
  stub?: string[];
}

/** Runs compiled deployments.js with a stub cli.js. */
function runOrchestrator(manifest: unknown, o: StubOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-orch-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  copyFileSync(built, join(dir, "dist", "deployments.js"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    (
      o.stub ?? [
        'import { appendFileSync } from "node:fs";',
        "const e = process.env;",
        "const rec = (phase) => appendFileSync(e.STUB_LOG, JSON.stringify({ phase, t: Date.now(), pid: process.pid, args: process.argv.slice(2), factory: e.KEEPER_FACTORY ?? null, state: e.KEEPER_STATE_PATH ?? null, heartbeatUrl: e.KEEPER_HEARTBEAT_URL ?? null }) + \"\\n\");",
        'rec("start");',
        "const hang = e.STUB_HANG_FACTORY && e.STUB_HANG_FACTORY === e.KEEPER_FACTORY;",
        "if (hang && e.STUB_IGNORE_SIGTERM) process.on('SIGTERM', () => {});",
        "const end = Date.now() + (hang ? 60_000 : 150); while (Date.now() < end) {}",
        'rec("end");',
        "process.exit(e.STUB_FAIL_FACTORY && e.STUB_FAIL_FACTORY === e.KEEPER_FACTORY ? 4 : 0);",
      ]
    ).join("\n"),
  );
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const log = join(dir, "log.txt");
  const stateDir = join(dir, "data");
  mkdirSync(stateDir);
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    KEEPER_DEPLOYMENT_PATH: manifestPath,
    KEEPER_STATE_PATH: join(stateDir, "state.json"),
    STUB_LOG: log,
    ...(o.env ?? {}),
  };
  const r = spawnSync(process.execPath, [join(dir, "dist", "deployments.js"), ...(o.args ?? ["run", "--once"])], {
    env,
    encoding: "utf8",
    timeout: 40_000,
  });
  const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const hbPath = join(stateDir, "heartbeat.json");
  const heartbeat = existsSync(hbPath) ? JSON.parse(readFileSync(hbPath, "utf8")) : null;
  return { status: r.status, signal: r.signal, lines, stderr: r.stderr, heartbeat, dir };
}

test("docker command: migrated manifest in daemon mode runs V1.5 and V1.6 as single ticks in every cycle", () => {
  // 1s interval and a 2.6s max duration: cycle at 0s, sleep 1s, cycle at ~1.2s, sleep, then stop before a third.
  const { status, lines } = runOrchestrator(migratedManifest(), {
    args: ["run", "--daemon", "--execute", "--max-duration-seconds", "2.6"],
    env: { KEEPER_INTERVAL_SECONDS: "1" },
  });
  assert.equal(status, 0);
  const starts = lines.filter((l) => l.phase === "start");
  assert.ok(starts.length >= 4, "expected at least two cycles of two suites, got " + starts.length);
  assert.equal(starts.length % 2, 0);
  for (let i = 0; i < starts.length; i += 2) {
    assert.equal(starts[i].state.endsWith("state.json"), true, "V1.5 first in cycle");
    assert.equal(starts[i + 1].state.endsWith("state-v1.6.json"), true, "V1.6 second in cycle");
  }
  for (const s of starts) assert.deepEqual(s.args, ["run", "--execute", "--once"], "suites run single ticks, never their own daemon loop");
  // Never overlapping.
  const phases = lines.map((l) => l.phase);
  for (let i = 0; i < phases.length; i += 2) assert.deepEqual(phases.slice(i, i + 2), ["start", "end"]);
});

test("timeout: a hung V1.5 suite is killed and reported, and V1.6 still runs", () => {
  const t0 = Date.now();
  const { status, lines, stderr, heartbeat } = runOrchestrator(migratedManifest(), {
    env: { STUB_HANG_FACTORY: v15.contracts.DirectLaunchFactory, KEEPER_SUITE_TIMEOUT_MS: "1500" },
  });
  assert.ok(Date.now() - t0 < 20_000, "hung suite must not block the job");
  assert.equal(status, 124);
  assert.match(stderr, /v1\.5: timeout/);
  const v16 = lines.filter((l) => l.state && l.state.endsWith("state-v1.6.json"));
  assert.equal(v16.length, 2, "V1.6 ran after the hung V1.5 suite was killed");
  assert.equal(heartbeat.failed, true);
  assert.equal(heartbeat.status, "degraded");
  assert.equal(heartbeat.suites["v1.5"].status, "timeout");
  assert.equal(heartbeat.suites["v1.5"].timedOut, true);
  assert.equal(heartbeat.suites["v1.6"].status, "ok");
});

test("timeout: a hung suite that ignores SIGTERM is killed with SIGKILL", () => {
  const t0 = Date.now();
  const { status, heartbeat } = runOrchestrator(migratedManifest(), {
    env: { STUB_HANG_FACTORY: v15.contracts.DirectLaunchFactory, STUB_IGNORE_SIGTERM: "1", KEEPER_SUITE_TIMEOUT_MS: "1000" },
  });
  assert.ok(Date.now() - t0 < 25_000);
  assert.equal(status, 124);
  assert.equal(heartbeat.suites["v1.5"].status, "timeout");
  assert.equal(heartbeat.suites["v1.6"].status, "ok");
});

test("heartbeat: failed V1.5 with passing V1.6 is reported as degraded, with each suite listed", () => {
  const { status, lines, heartbeat } = runOrchestrator(migratedManifest(), {
    env: { STUB_FAIL_FACTORY: v15.contracts.DirectLaunchFactory, KEEPER_HEARTBEAT_URL: "https://hc.example/uuid" },
  });
  assert.equal(status, 4);
  assert.equal(heartbeat.failed, true);
  assert.equal(heartbeat.status, "degraded");
  assert.equal(heartbeat.suites["v1.5"].status, "failed");
  assert.equal(heartbeat.suites["v1.5"].exitCode, 4);
  assert.equal(heartbeat.suites["v1.6"].status, "ok");
  for (const l of lines) assert.equal(l.heartbeatUrl, null, "children must not ping the shared heartbeat themselves");
});

test("heartbeat: both suites passing is reported as ok", () => {
  const { status, heartbeat } = runOrchestrator(migratedManifest());
  assert.equal(status, 0);
  assert.equal(heartbeat.failed, false);
  assert.equal(heartbeat.status, "ok");
  assert.deepEqual(Object.keys(heartbeat.suites), ["v1.5", "v1.6"]);
});

test("heartbeat: single V1.5 deployment keeps the child heartbeat URL and writes no combined file", () => {
  const { status, lines, heartbeat } = runOrchestrator(v15, { env: { KEEPER_HEARTBEAT_URL: "https://hc.example/uuid" } });
  assert.equal(status, 0);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].heartbeatUrl, "https://hc.example/uuid");
  assert.equal(heartbeat, null);
});

test("daemon: SIGTERM stops the orchestrator even when the running suite does not exit on SIGTERM", async () => {
  const { spawn } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "keeper-sig-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  copyFileSync(built, join(dir, "dist", "deployments.js"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    'process.on("SIGTERM", () => {});\nappendFileSyncSafe();\nfunction appendFileSyncSafe() { console.error("stub suite started"); }\nsetInterval(() => {}, 1000);\n',
  );
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(migratedManifest()));
  const child = spawn(process.execPath, [join(dir, "dist", "deployments.js"), "run", "--daemon"], {
    env: { PATH: process.env.PATH ?? "", KEEPER_DEPLOYMENT_PATH: manifestPath, KEEPER_STATE_PATH: join(dir, "state.json") },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (c) => (err += c));
  await new Promise((r) => setTimeout(r, 1500));
  const t0 = Date.now();
  child.kill("SIGTERM");
  const code = await new Promise<number | null>((resolve) => {
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, 25_000);
    child.on("exit", (c) => {
      clearTimeout(guard);
      resolve(c);
    });
  });
  assert.match(err, /stub suite started/);
  assert.notEqual(code, null, "orchestrator must exit after SIGTERM");
  assert.equal(code, 0);
  assert.ok(Date.now() - t0 < 20_000, "orchestrator should SIGKILL a suite that ignores SIGTERM");
});
