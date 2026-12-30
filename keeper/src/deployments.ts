/**
 * Deployment plan for one keeper job.
 *
 * deployments/xlayer-196.json describes the current deployment. After the V1.6
 * address migration (scripts/v16-migrate/migrate-v16.mjs on release/v1.6-rc) the
 * manifest becomes version 1.6 and keeps the V1.5 record as "previousV1_5"
 * ({ version, deploymentBlock, contracts }). V1.5 tokens still need the keeper,
 * so the job then runs V1.5 first and the later deployment second, one after the
 * other, never in parallel (both use the same keeper key and nonce).
 *
 * With only V1.5 deployed (no previousV1_5), the plan is a single run with the
 * unchanged environment and the existing state file.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress } from "viem";

export interface PlannedRun {
  label: string;
  /** Environment overrides applied on top of the job environment. Empty for the single V1.5 run. */
  env: Record<string, string>;
  statePath: string;
}

interface ManifestContracts {
  DirectLaunchFactory?: string;
  LpLocker?: string;
  FeeRouter?: string;
  HolderDividendFactory?: string;
  TaxRouter?: string;
}

interface Manifest {
  version?: string;
  deploymentBlock?: number | string;
  contracts?: ManifestContracts;
  previousV1_5?: {
    version?: string;
    deploymentBlock?: number | string;
    contracts?: ManifestContracts;
  };
}

function defaultManifestPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(here, "..", "..", "deployments", "xlayer-196.json"),
    resolve(here, "..", "..", "..", "deployments", "xlayer-196.json"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return resolve(here, "..", "..", "deployments", "xlayer-196.json");
}

function requireAddress(value: string | undefined, name: string): string {
  if (!value || !isAddress(value)) throw new Error(`Invalid or missing ${name} in deployment manifest`);
  return getAddress(value);
}

function requireBlock(value: number | string | undefined, name: string): string {
  if (value === undefined || value === null || value === "") throw new Error(`Missing ${name} in deployment manifest`);
  const v = BigInt(value);
  if (v < 0n) throw new Error(`Invalid ${name} in deployment manifest`);
  return v.toString();
}

function deploymentEnv(contracts: ManifestContracts, block: number | string | undefined, prefix: string, statePath: string): Record<string, string> {
  const env: Record<string, string> = {
    KEEPER_FACTORY: requireAddress(contracts.DirectLaunchFactory, `${prefix}.contracts.DirectLaunchFactory`),
    KEEPER_LP_LOCKER: requireAddress(contracts.LpLocker, `${prefix}.contracts.LpLocker`),
    KEEPER_FEE_ROUTER: requireAddress(contracts.FeeRouter, `${prefix}.contracts.FeeRouter`),
    KEEPER_DIVIDEND_FACTORY: requireAddress(contracts.HolderDividendFactory, `${prefix}.contracts.HolderDividendFactory`),
    KEEPER_START_BLOCK: requireBlock(block, `${prefix}.deploymentBlock`),
    KEEPER_STATE_PATH: statePath,
  };
  if (contracts.TaxRouter) env.KEEPER_TAX_ROUTER = requireAddress(contracts.TaxRouter, `${prefix}.contracts.TaxRouter`);
  return env;
}

/** Later-deployment state file lives beside the V1.5 state file, e.g. keeper-data/state-v1.6.json. */
export function laterStatePath(baseStatePath: string, version: string): string {
  const safe = version.replace(/[^0-9A-Za-z.]+/g, "-");
  const dir = dirname(baseStatePath);
  const name = `state-v${safe}.json`;
  return dir === "." ? name : join(dir, name);
}

export function planKeeperRuns(env: Record<string, string | undefined> = process.env): PlannedRun[] {
  const baseStatePath = env.KEEPER_STATE_PATH?.trim() || "keeper-data/state.json";
  const manifestPath = env.KEEPER_DEPLOYMENT_PATH?.trim() || defaultManifestPath();
  const single: PlannedRun[] = [{ label: "current", env: {}, statePath: baseStatePath }];
  if (!existsSync(manifestPath)) {
    if (env.KEEPER_DEPLOYMENT_PATH?.trim()) throw new Error(`Deployment file not found: ${manifestPath}`);
    return single;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const prev = manifest.previousV1_5;
  if (!prev) return single;
  const current = manifest.contracts ?? {};
  const prevContracts = prev.contracts ?? {};
  const prevFactory = requireAddress(prevContracts.DirectLaunchFactory, "previousV1_5.contracts.DirectLaunchFactory");
  const currentFactory = requireAddress(current.DirectLaunchFactory, "contracts.DirectLaunchFactory");
  if (prevFactory.toLowerCase() === currentFactory.toLowerCase()) return single;
  const version = String(manifest.version ?? "later");
  const laterState = laterStatePath(baseStatePath, version);
  if (resolve(laterState) === resolve(baseStatePath)) throw new Error("Later deployment state path collides with the V1.5 state path");
  return [
    {
      label: `v${String(prev.version ?? "1.5")}`,
      env: deploymentEnv(prevContracts, prev.deploymentBlock, "previousV1_5", baseStatePath),
      statePath: baseStatePath,
    },
    {
      label: `v${version}`,
      env: deploymentEnv(current, manifest.deploymentBlock, "manifest", laterState),
      statePath: laterState,
    },
  ];
}

export interface SuiteOutcome {
  label: string;
  statePath: string;
  /** "ok", "failed" (non-zero exit) or "timeout" (killed after the per-suite timeout). */
  status: "ok" | "failed" | "timeout";
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
}

export interface SuiteRunOptions {
  /** Per-suite wall-clock limit. A suite still running after this is killed. */
  timeoutMs: number;
  /** Grace between SIGTERM and SIGKILL for a suite that is being killed. */
  killGraceMs?: number;
}

export type RunSuite = (run: PlannedRun, env: Record<string, string | undefined>) => Promise<SuiteOutcome>;

const DEFAULT_SUITE_TIMEOUT_MS = 240_000;
const STOP_KILL_GRACE_MS = 10_000;

export function suiteTimeoutMs(env: Record<string, string | undefined>): number {
  const raw = env.KEEPER_SUITE_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_SUITE_TIMEOUT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid KEEPER_SUITE_TIMEOUT_MS: ${raw}`);
  return Math.floor(n);
}

function killTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    // Children run in their own process group, so hooks they start are killed too.
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited.
    }
  }
}

/** Runs one suite as a child process with a hard timeout. Never rejects. */
export function runSuiteProcess(
  command: string,
  args: string[],
  run: PlannedRun,
  env: Record<string, string | undefined>,
  opts: SuiteRunOptions,
  onChild?: (pid: number | undefined) => void,
): Promise<SuiteOutcome> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit", env: env as NodeJS.ProcessEnv, detached: true });
    onChild?.(child.pid);
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, "SIGTERM");
      killTimer = setTimeout(() => killTree(child.pid, "SIGKILL"), opts.killGraceMs ?? 10_000);
    }, opts.timeoutMs);
    const finish = (exitCode: number | null, signal: string | null) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      onChild?.(undefined);
      resolve({
        label: run.label,
        statePath: run.statePath,
        status: timedOut ? "timeout" : exitCode === 0 ? "ok" : "failed",
        exitCode,
        signal,
        durationMs: Date.now() - started,
      });
    };
    child.on("error", (error) => {
      console.error(`keeper: failed to start ${run.label}: ${error.message}`);
      finish(1, null);
    });
    child.on("exit", (code, signal) => finish(code, signal));
  });
}

/**
 * Runs each planned deployment strictly one after another. A failed or timed-out
 * suite does not skip the next one. Returns every suite outcome.
 */
export async function runSuitesSequentially(
  plan: PlannedRun[],
  baseEnv: Record<string, string | undefined>,
  runSuite: RunSuite,
  log: (m: string) => void = (m) => console.error(m),
  shouldStop: () => boolean = () => false,
): Promise<SuiteOutcome[]> {
  const outcomes: SuiteOutcome[] = [];
  for (const run of plan) {
    if (shouldStop()) {
      log(`keeper: stopping; not starting ${run.label}`);
      break;
    }
    if (plan.length > 1) log(`keeper: starting ${run.label} (state ${run.statePath})`);
    const outcome = await runSuite(run, childEnv(plan, run, baseEnv));
    if (plan.length > 1) {
      log(`keeper: finished ${run.label}: ${outcome.status} (exit code ${outcome.exitCode}${outcome.signal ? `, signal ${outcome.signal}` : ""})`);
    }
    outcomes.push(outcome);
  }
  return outcomes;
}

/**
 * With more than one suite, each child gets KEEPER_HEARTBEAT_URL removed: otherwise a
 * later suite that succeeds would ping the shared monitor after an earlier suite failed.
 * The orchestrator sends one combined ping instead.
 */
export function childEnv(plan: PlannedRun[], run: PlannedRun, baseEnv: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv, ...run.env };
  if (plan.length > 1) delete env.KEEPER_HEARTBEAT_URL;
  return env;
}

export interface CombinedHeartbeat {
  at: string;
  failed: boolean;
  /** "ok" when every suite succeeded, "degraded" when some failed, "failed" when all failed. */
  status: "ok" | "degraded" | "failed";
  suites: Record<string, { status: SuiteOutcome["status"]; exitCode: number | null; timedOut: boolean; durationMs: number }>;
}

export function combinedHeartbeat(outcomes: SuiteOutcome[], now: number = Date.now()): CombinedHeartbeat {
  const suites: CombinedHeartbeat["suites"] = {};
  for (const o of outcomes) {
    suites[o.label] = { status: o.status, exitCode: o.exitCode, timedOut: o.status === "timeout", durationMs: o.durationMs };
  }
  const bad = outcomes.filter((o) => o.status !== "ok").length;
  const status = bad === 0 ? "ok" : bad === outcomes.length ? "failed" : "degraded";
  return { at: new Date(now).toISOString(), failed: bad > 0, status, suites };
}

export function sharedHeartbeatPath(env: Record<string, string | undefined>, plan: PlannedRun[]): string {
  if (env.KEEPER_HEARTBEAT_PATH?.trim()) return env.KEEPER_HEARTBEAT_PATH.trim();
  const base = plan[0]?.statePath ?? "keeper-data/state.json";
  const dir = dirname(base);
  return dir === "." ? "heartbeat.json" : join(dir, "heartbeat.json");
}

async function postHeartbeat(url: string, body: unknown, timeoutMs = 10_000): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) console.error("heartbeat delivery failed: HTTP " + res.status);
  } catch {
    console.error("heartbeat delivery failed: network error or timeout");
  } finally {
    clearTimeout(timer);
  }
}

/** Writes the shared heartbeat file and, for multi-suite plans, sends one combined ping. */
export async function publishCombinedHeartbeat(
  plan: PlannedRun[],
  outcomes: SuiteOutcome[],
  env: Record<string, string | undefined>,
): Promise<CombinedHeartbeat> {
  const hb = combinedHeartbeat(outcomes);
  if (plan.length > 1) {
    const path = sharedHeartbeatPath(env, plan);
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(hb) + "\n");
    } catch {
      // Heartbeat file is best-effort.
    }
    const url = env.KEEPER_HEARTBEAT_URL?.trim();
    if (url) await postHeartbeat(hb.failed ? url.replace(/\/$/, "") + "/fail" : url, hb);
  }
  return hb;
}

export function exitCodeFor(outcomes: SuiteOutcome[]): number {
  let code = 0;
  for (const o of outcomes) {
    if (o.status === "timeout") code = code || 124;
    else if (o.status !== "ok") code = code || (o.exitCode && o.exitCode > 0 ? o.exitCode : 1);
  }
  return code;
}

function childArgs(args: string[]): string[] {
  // Each suite runs a single tick; the daemon loop lives in this orchestrator so that
  // the first suite's loop cannot block the second suite.
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--daemon") continue;
    // Handled by this orchestrator's loop, not by each single-tick child.
    if (a === "--max-duration-seconds") {
      i++;
      continue;
    }
    out.push(a);
  }
  if (args.includes("--daemon") && !out.includes("--once")) out.push("--once");
  return out;
}

function flagNumber(args: string[], flag: string): number | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  const n = Number(args[idx + 1]);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid ${flag}: ${args[idx + 1]}`);
  return n;
}

function intervalSeconds(env: Record<string, string | undefined>): number {
  const n = Number(env.KEEPER_INTERVAL_SECONDS ?? "180");
  return Number.isFinite(n) && n > 0 ? n : 180;
}

/** Sleeps in short steps so SIGTERM/SIGINT ends the wait promptly. */
async function sleepUnlessStopping(ms: number, isStopping: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  while (!isStopping() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, Math.min(500, Math.max(1, end - Date.now()))));
  }
}

async function main(): Promise<void> {
  const cliArgs = process.argv.slice(2);
  const daemon = cliArgs.includes("--daemon");
  const timeoutMs = suiteTimeoutMs(process.env);
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), "cli.js");
  const args = childArgs(cliArgs);

  let stopping = false;
  let currentPid: number | undefined;
  let stopKillTimer: NodeJS.Timeout | undefined;
  const stop = (sig: NodeJS.Signals) => {
    stopping = true;
    if (currentPid === undefined) return;
    killTree(currentPid, sig);
    // A suite running --once only notes SIGTERM and keeps going, so escalate to SIGKILL.
    if (!stopKillTimer) {
      const pid = currentPid;
      stopKillTimer = setTimeout(() => killTree(pid, "SIGKILL"), STOP_KILL_GRACE_MS);
    }
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));

  const maxDuration = flagNumber(cliArgs, "--max-duration-seconds");
  const deadline = maxDuration !== undefined ? Date.now() + maxDuration * 1000 : undefined;
  const interval = intervalSeconds(process.env);

  let lastCode = 0;
  do {
    const plan = planKeeperRuns(process.env);
    const outcomes = await runSuitesSequentially(plan, process.env, (run, env) =>
      runSuiteProcess(process.execPath, [cli, ...args], run, env, { timeoutMs }, (pid) => {
        currentPid = pid;
        if (pid === undefined && stopKillTimer) {
          clearTimeout(stopKillTimer);
          stopKillTimer = undefined;
        }
        // Stop arrived while no suite was running: kill the suite that just started.
        if (pid !== undefined && stopping) stop("SIGTERM");
      }),
      undefined,
      () => stopping,
    );
    const hb = await publishCombinedHeartbeat(plan, outcomes, process.env);
    if (plan.length > 1) {
      console.error(`keeper: cycle ${hb.status}; ` + outcomes.map((o) => `${o.label}=${o.status}`).join(" "));
    }
    lastCode = exitCodeFor(outcomes);
    if (!daemon || stopping) break;
    if (deadline !== undefined && Date.now() + interval * 1000 >= deadline) {
      console.error("keeper daemon reached max-duration-seconds; exiting cleanly");
      break;
    }
    await sleepUnlessStopping(interval * 1000, () => stopping);
  } while (daemon && !stopping);

  if (daemon) {
    // Single-suite children run as --once, so the orchestrator sends the daemon's stopped alert.
    const baseState = process.env.KEEPER_STATE_PATH?.trim() || "keeper-data/state.json";
    try {
      const { Alerter, loadAlertConfig } = await import("./alerts.js");
      await new Alerter(loadAlertConfig(process.env, baseState), (m) => console.error(m)).onStop(
        stopping ? "SIGTERM/SIGINT" : "loop finished",
      );
    } catch (e) {
      console.error("failed to send stopped alert: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  // The daemon keeps looping after failed cycles (failures show in the heartbeat and alerts)
  // and exits 0 on stop. One-shot runs report suite failures through the exit code.
  if (stopKillTimer) clearTimeout(stopKillTimer);
  process.exitCode = daemon ? 0 : lastCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
