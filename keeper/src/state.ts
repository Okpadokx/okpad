/** Persistent keeper state (holder scans & failed-payout tracking), written atomically. */
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { emptyScanState, type HolderScanState } from "./holders.js";

export const KEEPER_STATE_VERSION = 1;

export interface FailedPayoutScanState {
  lastBlock: string | null;
  lastBlockHash: string | null;
  /** Cached contract deployment block so cold starts never scan before creation. */
  deploymentBlock?: string | null;
  /** Lowercase addresses that emitted PayoutFailed and have not yet cleared to 0. */
  users: Record<string, 1>;
}

export interface KeeperState {
  version: number;
  chainId: number;
  factory: string;
  holders: Record<string, HolderScanState>;
  failedPayouts?: Record<string, FailedPayoutScanState>;
  lastRunAt: string | null;
  runs: number;
}

export function emptyFailedPayoutState(): FailedPayoutScanState {
  return { lastBlock: null, lastBlockHash: null, users: {} };
}

export function emptyKeeperState(chainId: number, factory: string): KeeperState {
  return {
    version: KEEPER_STATE_VERSION,
    chainId,
    factory,
    holders: {},
    failedPayouts: {},
    lastRunAt: null,
    runs: 0,
  };
}

export function loadState(path: string, chainId: number, factory: string): KeeperState {
  if (!existsSync(path)) return emptyKeeperState(chainId, factory);
  const parsed = JSON.parse(readFileSync(path, "utf8")) as KeeperState;
  if (parsed.version !== KEEPER_STATE_VERSION) throw new Error(`Unsupported keeper state version ${parsed.version}`);
  if (parsed.chainId !== chainId) throw new Error(`Keeper state is for chain ${parsed.chainId}, expected ${chainId}`);
  if (parsed.factory.toLowerCase() !== factory.toLowerCase()) {
    // New deployment: holder history starts over.
    return emptyKeeperState(chainId, factory);
  }
  parsed.failedPayouts ??= {};
  return parsed;
}

export function holderStateFor(state: KeeperState, token: string): HolderScanState {
  const key = token.toLowerCase();
  state.holders[key] ??= emptyScanState();
  return state.holders[key]!;
}

export function failedPayoutStateFor(state: KeeperState, pool: string): FailedPayoutScanState {
  state.failedPayouts ??= {};
  const key = pool.toLowerCase();
  state.failedPayouts[key] ??= emptyFailedPayoutState();
  return state.failedPayouts[key]!;
}

export function saveState(path: string, state: KeeperState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, path);
}
