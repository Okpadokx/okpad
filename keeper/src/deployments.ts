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
import { spawnSync } from "node:child_process";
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

export type RunOne = (run: PlannedRun, env: Record<string, string | undefined>) => number;

/** Runs each planned deployment strictly one after another. Returns non-zero if any run failed. */
export function runSequentially(
  plan: PlannedRun[],
  baseEnv: Record<string, string | undefined>,
  runOne: RunOne,
  log: (m: string) => void = (m) => console.error(m),
): number {
  let failed = 0;
  for (const run of plan) {
    if (plan.length > 1) log(`keeper: starting ${run.label} (state ${run.statePath})`);
    const code = runOne(run, { ...baseEnv, ...run.env });
    if (plan.length > 1) log(`keeper: finished ${run.label} with exit code ${code}`);
    if (code !== 0) failed = code;
  }
  return failed;
}

function main(): void {
  const cliArgs = process.argv.slice(2);
  const plan = planKeeperRuns(process.env);
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), "cli.js");
  const code = runSequentially(plan, process.env, (_run, env) => {
    // spawnSync blocks until the child exits, so the next deployment never overlaps this one.
    const r = spawnSync(process.execPath, [cli, ...cliArgs], { stdio: "inherit", env: env as NodeJS.ProcessEnv });
    if (r.error) {
      console.error(`keeper: failed to start: ${r.error.message}`);
      return 1;
    }
    return r.status ?? 1;
  });
  process.exitCode = code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
