import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DEFAULT_RUN_TIMEOUT_MS, laterStatePath, planKeeperRuns, runSequentially } from "../src/deployments.js";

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

// The V1.5 manifest as it was before the switch, so these tests also pass on a repository that already moved to V1.6.
const v15 = (() => {
  const { previousV1_5, ...current } = JSON.parse(readFileSync(join(repoRoot, "deployments", "xlayer-196.json"), "utf8"));
  return previousV1_5 ? { ...current, ...previousV1_5 } : current;
})();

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
  const plan = planKeeperRuns({
    KEEPER_DEPLOYMENT_PATH: writeManifest(v15),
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

test("sequential: the second deployment starts only after the first has finished, and failures propagate", () => {
  const events: string[] = [];
  let active = 0;
  const plan = planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: writeManifest(migratedManifest()), KEEPER_STATE_PATH: "keeper-data/state.json" });
  const code = runSequentially(
    plan,
    { BASE: "1" },
    (run, env) => {
      active++;
      assert.equal(active, 1, "runs must never overlap");
      events.push("start " + run.label + " " + env.KEEPER_STATE_PATH + " base=" + env.BASE);
      active--;
      events.push("end " + run.label);
      return run.label === "v1.5" ? 3 : 0;
    },
    () => {},
  );
  assert.deepEqual(events, [
    "start v1.5 keeper-data/state.json base=1",
    "end v1.5",
    "start v1.6 keeper-data/state-v1.6.json base=1",
    "end v1.6",
  ]);
  assert.equal(code, 3);
});

/**
 * Runs the compiled deployments.js with a stub cli.js that records start/end times,
 * pid, args and the deployment env, and exits 4 when asked (STUB_FAIL_FACTORY).
 */
async function runEntrypoint(manifest: unknown, extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-entry-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  cpSync(dirname(built), join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    [
      'import { appendFileSync, writeFileSync } from "node:fs";',
      "const e = process.env;",
      "const rec = (phase) => appendFileSync(e.STUB_LOG, JSON.stringify({ phase, t: Date.now(), pid: process.pid, args: process.argv.slice(2), factory: e.KEEPER_FACTORY ?? null, state: e.KEEPER_STATE_PATH ?? null, start: e.KEEPER_START_BLOCK ?? null, gas: e.KEEPER_RUN_GAS_BUDGET ?? null, heartbeat: e.KEEPER_HEARTBEAT_URL ?? null }) + \"\\n\");",
      'rec("start");',
      'if (e.STUB_HANG_FACTORY && e.STUB_HANG_FACTORY === e.KEEPER_FACTORY) { process.on("SIGTERM", () => {}); while (true) {} }',
      "if (e.STUB_GAS_USED) writeFileSync(e.KEEPER_GAS_REPORT_PATH, e.STUB_GAS_USED);",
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
  // Local stand-in for the heartbeat monitor and the alert webhook.
  const pings: string[] = [];
  const alerts: { kind: string; message: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.url!.startsWith("/ping")) pings.push(req.url!);
      else alerts.push(JSON.parse(body));
      res.end("ok");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  env.KEEPER_HEARTBEAT_URL = base + "/ping";
  env.KEEPER_ALERT_WEBHOOK_URL = base + "/alert";
  const run = () =>
    new Promise<{ status: number | null; stderr: string }>((done) => {
      const child = spawn(process.execPath, [join(dir, "dist", "deployments.js"), "run", "--once"], { env, cwd: dir });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => done({ status, stderr }));
    });
  let r = await run();
  if (extraEnv.STUB_RUN_TWICE) r = await run();
  server.close();
  const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { status: r.status, lines, stderr: r.stderr, pings, alerts };
}

test("entrypoint: V1.5-only manifest starts exactly one keeper process with the unchanged env and state path", async () => {
  assert.ok(existsSync(built), "compiled deployments.js missing");
  const { status, lines } = await runEntrypoint(v15);
  assert.equal(status, 0);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].args, ["run", "--once"]);
  assert.equal(lines[0].factory, null, "no KEEPER_FACTORY override for the single V1.5 run");
  assert.equal(lines[0].state, "keeper-data/state.json");
});

test("entrypoint: migrated manifest runs V1.5 then V1.6 as separate processes that never overlap", async () => {
  const { status, lines } = await runEntrypoint(migratedManifest());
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

test("entrypoint: a failed V1.5 run does not skip V1.6, and the job still exits non-zero", async () => {
  const { status, lines } = await runEntrypoint(migratedManifest(), { STUB_FAIL_FACTORY: v15.contracts.DirectLaunchFactory });
  assert.equal(status, 4);
  assert.equal(lines.length, 4);
  assert.equal(lines[2].state, "keeper-data/state-v1.6.json");
});

test("entrypoint: a hung V1.5 run is stopped at the time limit, V1.6 still runs, and the job reports failure once", async () => {
  const t0 = Date.now();
  const { status, lines, pings, stderr } = await runEntrypoint(migratedManifest(), {
    STUB_HANG_FACTORY: v15.contracts.DirectLaunchFactory,
    KEEPER_RUN_TIMEOUT_MS: "1500",
  });
  assert.notEqual(status, 0);
  assert.ok(Date.now() - t0 < 15_000);
  assert.deepEqual(lines.map((l) => l.phase), ["start", "start", "end"]);
  assert.equal(lines[1].state, "keeper-data/state-v1.6.json");
  assert.match(stderr, /v1\.5 run stopped after/);
  assert.deepEqual(pings, ["/ping/fail"]);
});

test("entrypoint: two hung runs in a row raise one alert that says why", async () => {
  const { alerts } = await runEntrypoint(migratedManifest(), {
    STUB_HANG_FACTORY: v15.contracts.DirectLaunchFactory,
    KEEPER_RUN_TIMEOUT_MS: "1000",
    STUB_RUN_TWICE: "1",
  });
  assert.deepEqual(alerts.map((a) => a.kind), ["repeated_failure"]);
  assert.match(alerts[0]!.message, /2 keeper runs failed in a row: v1\.5 run stopped/);
});

test("entrypoint: one heartbeat per job, a success only when every deployment succeeded", async () => {
  const good = await runEntrypoint(migratedManifest());
  assert.deepEqual(good.pings, ["/ping"]);
  assert.ok(good.lines.every((l) => l.heartbeat === ""), "the runs themselves must not ping");
  assert.deepEqual((await runEntrypoint(v15)).pings, ["/ping"]);
  // The first run fails and the second succeeds: the later success must not hide the failure.
  const bad = await runEntrypoint(migratedManifest(), { STUB_FAIL_FACTORY: v15.contracts.DirectLaunchFactory });
  assert.deepEqual(bad.pings, ["/ping/fail"]);
});

test("entrypoint: the runs share one gas budget", async () => {
  const starts = async (env: Record<string, string>) =>
    (await runEntrypoint(migratedManifest(), { KEEPER_RUN_GAS_BUDGET: "30000000", ...env })).lines.filter((l) => l.phase === "start").map((l) => l.gas);
  assert.deepEqual(await starts({ STUB_GAS_USED: "4000000" }), ["15000000", "26000000"], "V1.6 gets what V1.5 left");
  assert.deepEqual(await starts({}), ["15000000", "15000000"], "an unreported run counts as its full share");
});

test("workflow: the job time limit leaves room for two runs at the default time limit", () => {
  const minutes = Number(/^    timeout-minutes: (\d+)$/m.exec(workflow)![1]);
  assert.ok(minutes * 60_000 >= 2 * DEFAULT_RUN_TIMEOUT_MS + 5 * 60_000);
});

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

async function runDaemonEntrypoint(manifest: unknown, extraEnv: Record<string, string> = {}, args: string[] = ["run", "--daemon", "--execute", "--max-duration-seconds", "2.6"]) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-daemon-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  cpSync(dirname(built), join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    [
      'import { appendFileSync } from "node:fs";',
      "const e = process.env;",
      "const rec = (phase) => appendFileSync(e.STUB_LOG, JSON.stringify({ phase, t: Date.now(), pid: process.pid, args: process.argv.slice(2), factory: e.KEEPER_FACTORY ?? null, state: e.KEEPER_STATE_PATH ?? null }) + \"\\n\");",
      'rec("start");',
      'if (e.STUB_HANG) { process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); }',
      "else { const end = Date.now() + 80; while (Date.now() < end) {} rec(\"end\"); process.exit(0); }",
    ].join("\n"),
  );
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const log = join(dir, "log.txt");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    KEEPER_DEPLOYMENT_PATH: manifestPath,
    KEEPER_STATE_PATH: join(dir, "state.json"),
    STUB_LOG: log,
    KEEPER_INTERVAL_SECONDS: "1",
    ...extraEnv,
  };
  const child = spawn(process.execPath, [join(dir, "dist", "deployments.js"), ...args], { env, cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const status = await new Promise<number | null>((done) => {
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      done(null);
    }, 20_000);
    child.on("close", (code) => {
      clearTimeout(guard);
      done(code);
    });
  });
  const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status, lines, stderr };
}

test("docker command: migrated manifest in daemon mode runs V1.5 and V1.6 as single ticks in every cycle", async () => {
  assert.ok(existsSync(built), "compiled deployments.js missing");
  const { status, lines } = await runDaemonEntrypoint(migratedManifest());
  assert.equal(status, 0);
  const starts = lines.filter((l) => l.phase === "start");
  assert.ok(starts.length >= 4, "expected at least two cycles of two suites, got " + starts.length);
  assert.equal(starts.length % 2, 0);
  for (let i = 0; i < starts.length; i += 2) {
    assert.equal(String(starts[i].state).endsWith("state.json"), true, "V1.5 first in cycle");
    assert.equal(String(starts[i + 1].state).endsWith("state-v1.6.json"), true, "V1.6 second in cycle");
  }
  for (const s of starts) assert.deepEqual(s.args, ["run", "--execute", "--once"], "suites run single ticks, never their own daemon loop");
  const phases = lines.map((l) => l.phase);
  for (let i = 0; i < phases.length; i += 2) assert.deepEqual(phases.slice(i, i + 2), ["start", "end"]);
});

test("daemon: SIGTERM stops the orchestrator even when the running suite does not exit on SIGTERM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "keeper-sig-"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(join(keeperRoot, "node_modules"), join(dir, "node_modules"));
  cpSync(dirname(built), join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(dir, "dist", "cli.js"),
    'process.on("SIGTERM", () => {});\nconsole.error("stub suite started");\nsetInterval(() => {}, 1000);\n',
  );
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(migratedManifest()));
  const child = spawn(process.execPath, [join(dir, "dist", "deployments.js"), "run", "--daemon"], {
    env: { PATH: process.env.PATH ?? "", KEEPER_DEPLOYMENT_PATH: manifestPath, KEEPER_STATE_PATH: join(dir, "state.json") },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (c) => (err += c));
  await new Promise((r) => setTimeout(r, 800));
  const t0 = Date.now();
  child.kill("SIGTERM");
  const code = await new Promise<number | null>((resolve) => {
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, 15_000);
    child.on("exit", (c) => {
      clearTimeout(guard);
      resolve(c);
    });
  });
  assert.match(err, /stub suite started/);
  assert.notEqual(code, null, "orchestrator must exit after SIGTERM");
  assert.equal(code, 0);
  assert.ok(Date.now() - t0 < 10_000, "orchestrator should SIGKILL a suite that ignores SIGTERM");
});
