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
 *
 * One-shot runs (not --daemon) also get:
 *  - a time limit each (KEEPER_RUN_TIMEOUT_MS, default 8 minutes), so a hung run cannot block the next one;
 *  - one shared gas budget (KEEPER_RUN_GAS_BUDGET): every run may use an equal share of what is left, so an
 *    earlier run always leaves room for the later ones and they can use whatever it did not spend;
 *  - one heartbeat for the whole job, sent after the last run: success only if every run succeeded, else /fail.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress } from "viem";
import { Alerter, loadAlertConfig, sendHeartbeat } from "./alerts.js";
import { CHAIN_ID, loadConfig } from "./config.js";
import { loadState, saveState } from "./state.js";

export const DEFAULT_RUN_TIMEOUT_MS = 8 * 60_000;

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
  /** Contracts added beside the current deployment. */
  addons?: { CoinBurnerFactory?: string };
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
      env: {
        ...deploymentEnv(current, manifest.deploymentBlock, "manifest", laterState),
        ...(manifest.addons?.CoinBurnerFactory ? { KEEPER_COIN_BURNER_FACTORY: requireAddress(manifest.addons.CoinBurnerFactory, "manifest.addons.CoinBurnerFactory") } : {}),
      },
      statePath: laterState,
    },
  ];
}

export interface RunResult {
  code: number;
  /** Gas this run reserved, or null when it did not report it (it crashed or was stopped). */
  gasUsed: bigint | null;
}

export type RunOne = (run: PlannedRun, env: Record<string, string | undefined>) => number | RunResult;

/**
 * Runs each planned deployment strictly one after another. Returns non-zero if any run failed.
 * With gasBudget, a run gets the unspent budget divided by the number of runs still to come, itself included.
 */
export function runSequentially(
  plan: PlannedRun[],
  baseEnv: Record<string, string | undefined>,
  runOne: RunOne,
  log: (m: string) => void = (m) => console.error(m),
  gasBudget?: bigint,
): number {
  let failed = 0;
  let gasLeft = gasBudget;
  plan.forEach((run, index) => {
    const share = gasLeft === undefined ? undefined : gasLeft / BigInt(plan.length - index);
    if (plan.length > 1) log(`keeper: starting ${run.label} (state ${run.statePath})`);
    const env = { ...baseEnv, ...run.env, ...(share === undefined ? {} : { KEEPER_RUN_GAS_BUDGET: share.toString() }) };
    const outcome = runOne(run, env);
    const { code, gasUsed } = typeof outcome === "number" ? { code: outcome, gasUsed: null } : outcome;
    if (gasLeft !== undefined && share !== undefined) {
      const spent = gasUsed === null || gasUsed > share ? share : gasUsed; // unknown counts as all of it
      gasLeft -= spent;
    }
    if (plan.length > 1) log(`keeper: finished ${run.label} with exit code ${code}`);
    if (code !== 0) failed = code;
  });
  return failed;
}

function runTimeoutMs(env: Record<string, string | undefined>): number {
  const raw = env.KEEPER_RUN_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_RUN_TIMEOUT_MS;
  const v = Number(raw);
  if (!Number.isInteger(v) || v <= 0) throw new Error(`Invalid KEEPER_RUN_TIMEOUT_MS: ${raw}`);
  return v;
}

/** A run that was stopped cannot count itself as failed, so do it here. Same rules and cooldown as its own alerts. */
async function recordStoppedRun(env: Record<string, string | undefined>, reason: string): Promise<void> {
  try {
    const config = loadConfig(env);
    const state = loadState(config.statePath, CHAIN_ID, config.addresses.factory);
    const alerter = new Alerter(loadAlertConfig(env, config.statePath), (m) => console.error(m), undefined, undefined, state.alerts);
    await alerter.recordFailure(reason);
    state.alerts = alerter.snapshot();
    saveState(config.statePath, state);
  } catch (error) {
    console.error("keeper: could not record the stopped run: " + (error instanceof Error ? error.message : String(error)));
  }
}

async function main(): Promise<void> {
  const cliArgs = process.argv.slice(2);
  const plan = planKeeperRuns(process.env);
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), "cli.js");
  if (cliArgs.includes("--daemon")) {
    // A daemon never ends, so a second deployment behind it would never be served.
    if (plan.length > 1) throw new Error("--daemon serves one deployment; use run --once, or start one daemon per deployment with cli.js");
    process.exitCode = spawnSync(process.execPath, [cli, ...cliArgs], { stdio: "inherit" }).status ?? 1;
    return;
  }

  const timeout = runTimeoutMs(process.env);
  const { runGasBudget, dryRun } = loadConfig(process.env, { execute: cliArgs.includes("--execute") });
  const scratch = mkdtempSync(join(tmpdir(), "okpad-keeper-"));
  const stopped: { env: Record<string, string | undefined>; reason: string }[] = [];
  let code = 1;
  try {
    code = runSequentially(
      plan,
      { ...process.env, KEEPER_HEARTBEAT_URL: "" }, // sent once below, for the whole job
      (run, env) => {
        const gasFile = join(scratch, run.label + ".gas");
        // spawnSync blocks until the child exits, so the next deployment never overlaps this one. SIGKILL because
        // the CLI treats SIGTERM as "finish the current run first", which a hung run never does.
        const r = spawnSync(process.execPath, [cli, ...cliArgs], {
          stdio: "inherit",
          env: { ...env, KEEPER_GAS_REPORT_PATH: gasFile } as NodeJS.ProcessEnv,
          timeout,
          killSignal: "SIGKILL",
        });
        if (r.error) {
          const timedOut = (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
          const reason = timedOut ? `${run.label} run stopped after ${Math.round(timeout / 1000)}s without finishing` : `failed to start: ${r.error.message}`;
          console.error(`keeper: ${reason}`);
          stopped.push({ env, reason });
          return { code: 1, gasUsed: null };
        }
        const gasUsed = existsSync(gasFile) ? BigInt(readFileSync(gasFile, "utf8")) : null;
        return { code: r.status ?? 1, gasUsed };
      },
      undefined,
      runGasBudget,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  process.exitCode = code;
  for (const s of stopped) await recordStoppedRun(s.env, s.reason);
  await sendHeartbeat(loadAlertConfig(process.env, plan[0]!.statePath), { at: new Date().toISOString(), failed: code !== 0, dryRun, runs: plan.length });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
