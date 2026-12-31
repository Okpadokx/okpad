/** Persistent keeper state (holder scans, failed-payout tracking & per-token backoff), written atomically. */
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

export interface AlertPersistenceState {
  consecutiveFailures: number;
  active: Record<string, number>;
}

export interface TokenBackoffState {
  consecutiveErrors: number;
  nextRetryAt: string;
  lastError: string;
}

export interface PendingTxState {
  hash: string;
  nonce: string;
  label: string;
  /** Signed transaction bytes. A later run rebroadcasts these instead of signing a second payment. */
  raw?: string;
}

export interface KeeperState {
  version: number;
  chainId: number;
  factory: string;
  holders: Record<string, HolderScanState>;
  failedPayouts?: Record<string, FailedPayoutScanState>;
  tokenBackoff?: Record<string, TokenBackoffState>;
  buybackBackoff?: Record<string, TokenBackoffState>;
  alerts?: AlertPersistenceState;
  /** Last signed transaction that was prepared but not yet confirmed. */
  pendingTx?: PendingTxState | null;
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
    tokenBackoff: {},
    buybackBackoff: {},
    pendingTx: null,
    lastRunAt: null,
    runs: 0,
  };
}

export function loadState(path: string, chainId: number, factory: string): KeeperState {
  if (!existsSync(path)) return emptyKeeperState(chainId, factory);
  let parsed: KeeperState;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as KeeperState;
    if (typeof parsed?.factory !== "string") throw new Error("no factory in it");
  } catch (error) {
    // Everything in it can be read from the chain again, so a broken file must not stop every later run.
    const aside = path.replace(/\.json$/, "") + ".damaged.json.tmp"; // a name scripts/ci/check-keeper-state.mjs ignores
    renameSync(path, aside);
    console.error(`keeper state ${path} is damaged (${error instanceof Error ? error.message : String(error)}); kept as ${aside}, starting over`);
    return emptyKeeperState(chainId, factory);
  }
  if (parsed.version !== KEEPER_STATE_VERSION) throw new Error(`Unsupported keeper state version ${parsed.version}`);
  if (parsed.chainId !== chainId) throw new Error(`Keeper state is for chain ${parsed.chainId}, expected ${chainId}`);
  if (parsed.factory.toLowerCase() !== factory.toLowerCase()) {
    // New deployment: holder history starts over.
    return emptyKeeperState(chainId, factory);
  }
  parsed.holders ??= {};
  parsed.failedPayouts ??= {};
  parsed.tokenBackoff ??= {};
  parsed.buybackBackoff ??= {};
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

/** Exponential backoff for a persistently failing token: 5m, 10m, 20m, 40m, capped at 60m. */
export function recordTokenFailure(state: KeeperState, token: string, error: string, nowMs = Date.now()): TokenBackoffState {
  state.tokenBackoff ??= {};
  const key = token.toLowerCase();
  const prev = state.tokenBackoff[key];
  const consecutiveErrors = (prev?.consecutiveErrors ?? 0) + 1;
  const delayMs = Math.min(5 * 60_000 * 2 ** (consecutiveErrors - 1), 60 * 60_000);
  const entry: TokenBackoffState = {
    consecutiveErrors,
    nextRetryAt: new Date(nowMs + delayMs).toISOString(),
    lastError: error,
  };
  state.tokenBackoff[key] = entry;
  return entry;
}

export function clearTokenBackoff(state: KeeperState, token: string): void {
  if (!state.tokenBackoff) return;
  delete state.tokenBackoff[token.toLowerCase()];
}

export function activeTokenBackoff(state: KeeperState, token: string, nowMs = Date.now()): TokenBackoffState | null {
  const entry = state.tokenBackoff?.[token.toLowerCase()];
  if (!entry) return null;
  if (Date.parse(entry.nextRetryAt) <= nowMs) return null;
  return entry;
}

/** Quiet backoff for buyback routes (PartialFillTooSmall or unconfigured routes): 15m -> 60m. */
export function recordBuybackBackoff(state: KeeperState, key: string, reason: string, nowMs = Date.now()): TokenBackoffState {
  state.buybackBackoff ??= {};
  const k = key.toLowerCase();
  const prev = state.buybackBackoff[k];
  const consecutiveErrors = (prev?.consecutiveErrors ?? 0) + 1;
  const delayMs = Math.min(15 * 60_000 * 2 ** (consecutiveErrors - 1), 60 * 60_000);
  const entry: TokenBackoffState = {
    consecutiveErrors,
    nextRetryAt: new Date(nowMs + delayMs).toISOString(),
    lastError: reason,
  };
  state.buybackBackoff[k] = entry;
  return entry;
}

export function clearBuybackBackoff(state: KeeperState, key: string): void {
  if (!state.buybackBackoff) return;
  delete state.buybackBackoff[key.toLowerCase()];
}

export function activeBuybackBackoff(state: KeeperState, key: string, nowMs = Date.now()): TokenBackoffState | null {
  const entry = state.buybackBackoff?.[key.toLowerCase()];
  if (!entry) return null;
  if (Date.parse(entry.nextRetryAt) <= nowMs) return null;
  return entry;
}

export function saveState(path: string, state: KeeperState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, path);
}
