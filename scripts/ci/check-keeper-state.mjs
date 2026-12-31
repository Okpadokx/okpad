#!/usr/bin/env node
/**
 * Cleans the keeper's saved state before the bot uses it and before it is saved again.
 *
 *   node scripts/ci/check-keeper-state.mjs <directory> [more directories]
 *
 * The state lives on a branch that anyone with write access can change, so it is untrusted input. Fails on a symlink,
 * an unexpected file or a broken file. Drops single entries that could mislead the bot: a token paused far into the
 * future (it would never be paid), an alert marked as already sent in the future (it would never fire), malformed
 * addresses, blocks or balances. A dropped token is simply scanned again.
 *
 * If it fails on every run, delete the keeper-state branch on GitHub: the next run starts a new history from the chain.
 */
import fs from "node:fs";
import path from "node:path";
import { isMain, safe } from "./lib.mjs";

const MAX_BYTES = 50 * 1024 * 1024;
/** The bot never pauses a token for more than 60 minutes (keeper/src/state.ts). */
const MAX_PAUSE_MS = 61 * 60_000;
const FILE = /^state(-v[0-9A-Za-z.-]{1,20})?\.json$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const BUYBACK_KEY = /^[0-9a-z:_-]{1,120}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const DECIMAL = /^\d{1,78}$/;
const ALERTS = new Set(["low_balance", "repeated_failure", "stopped", "parked_fees", "recovered"]);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const block = (v) => v === null || v === undefined || (typeof v === "string" && /^\d{1,15}$/.test(v));
const cursorOk = (s) => isObject(s) && block(s.lastBlock) && block(s.deploymentBlock) && startOk(s) && (s.lastBlockHash === null || (typeof s.lastBlockHash === "string" && HASH.test(s.lastBlockHash)));
/** A start block beyond the last scanned block would make the bot believe there is nothing to scan and nobody to pay. */
const startOk = (s) => s.lastBlock == null || s.deploymentBlock == null || BigInt(s.deploymentBlock) <= BigInt(s.lastBlock);
const addressSet = (v) => isObject(v) && Object.entries(v).every(([k, n]) => ADDRESS.test(k) && n === 1);

/** Returns the cleaned state and a list of what was dropped. Throws when the file as a whole is not usable. */
export function cleanState(state, now = Date.now()) {
  if (!isObject(state) || state.version !== 1 || state.chainId !== 196) throw new Error("not a version 1 keeper state for chain 196");
  if (typeof state.factory !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(state.factory)) throw new Error("factory is not an address");
  const dropped = [];
  const keep = (group, ok) => {
    const out = {};
    if (state[group] !== undefined && !isObject(state[group])) dropped.push(group);
    for (const [k, v] of Object.entries(isObject(state[group]) ? state[group] : {})) {
      if (ok(k, v)) out[k] = v;
      else dropped.push(`${group} ${safe(k, 60)}`);
    }
    return out;
  };
  const pauseOk = (v) => {
    if (!isObject(v) || !Number.isInteger(v.consecutiveErrors) || v.consecutiveErrors < 0 || typeof v.lastError !== "string" || typeof v.nextRetryAt !== "string") return false;
    const at = Date.parse(v.nextRetryAt);
    return Number.isFinite(at) && at <= now + MAX_PAUSE_MS;
  };
  const clean = {
    version: 1,
    chainId: 196,
    factory: state.factory,
    holders: keep("holders", (k, v) => ADDRESS.test(k) && cursorOk(v) && isObject(v.balances) && Object.entries(v.balances).every(([a, b]) => ADDRESS.test(a) && typeof b === "string" && DECIMAL.test(b)) && (v.seen === undefined || addressSet(v.seen))),
    failedPayouts: keep("failedPayouts", (k, v) => ADDRESS.test(k) && cursorOk(v) && addressSet(v.users)),
    tokenBackoff: keep("tokenBackoff", (k, v) => ADDRESS.test(k) && pauseOk(v)),
    buybackBackoff: keep("buybackBackoff", (k, v) => BUYBACK_KEY.test(k) && pauseOk(v)),
    lastRunAt: typeof state.lastRunAt === "string" && Number.isFinite(Date.parse(state.lastRunAt)) ? new Date(state.lastRunAt).toISOString() : null,
    runs: Number.isSafeInteger(state.runs) && state.runs >= 0 ? state.runs : 0,
  };
  for (const v of [...Object.values(clean.tokenBackoff), ...Object.values(clean.buybackBackoff)]) v.lastError = v.lastError.slice(0, 500);
  // Without a scanned block there is nothing to compare the start block with. The bot looks it up again.
  for (const v of [...Object.values(clean.holders), ...Object.values(clean.failedPayouts)]) if (v.lastBlock == null && v.deploymentBlock != null) v.deploymentBlock = null;
  if (state.alerts !== undefined) {
    const active = {};
    for (const [k, v] of Object.entries(isObject(state.alerts?.active) ? state.alerts.active : {})) {
      if (ALERTS.has(k) && Number.isFinite(v) && v <= now + 60_000) active[k] = v;
      else dropped.push(`alert ${safe(k, 40)}`);
    }
    const n = state.alerts?.consecutiveFailures;
    clean.alerts = { consecutiveFailures: Number.isSafeInteger(n) && n >= 0 ? n : 0, active };
  }
  if (state.pendingTx !== undefined) {
    const pending = pendingTxOk(state.pendingTx);
    if (pending === undefined) dropped.push("pendingTx");
    else clean.pendingTx = pending;
  }
  return { state: clean, dropped };
}

const RAW = /^0x[0-9a-fA-F]{2,200000}$/;
const LABEL = /^[\x20-\x7e]{1,200}$/;

/** Keep a saved hash the keeper still needs. Drop a malformed record so it cannot stall every later run. */
function pendingTxOk(value) {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  if (typeof value.hash !== "string" || !HASH.test(value.hash)) return undefined;
  if (typeof value.nonce !== "string" || !DECIMAL.test(value.nonce)) return undefined;
  if (typeof value.label !== "string" || !LABEL.test(value.label)) return undefined;
  const pending = { hash: value.hash, nonce: value.nonce, label: value.label };
  if (value.raw !== undefined) {
    if (typeof value.raw !== "string" || !RAW.test(value.raw)) return undefined;
    pending.raw = value.raw;
  }
  return pending;
}

export function cleanDirectory(dir, now = Date.now()) {
  const notes = [];
  if (!fs.existsSync(dir)) return notes;
  for (const name of fs.readdirSync(dir)) {
    if (name === ".git") continue;
    const file = path.join(dir, name);
    if (!fs.lstatSync(file).isFile()) throw new Error(`${safe(name)} is not a regular file`);
    // .tmp: half-written file of a run that was stopped. It is never used or saved.
    if (/^(alerts\.jsonl|heartbeat\.json|state[0-9A-Za-z.-]*\.json\.tmp)$/.test(name)) continue;
    if (!FILE.test(name)) throw new Error(`unexpected file ${safe(name)}`);
    if (fs.statSync(file).size > MAX_BYTES) throw new Error(`${name} is too large`);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error(`${name} is not valid JSON`);
    }
    const { state, dropped } = cleanState(parsed, now);
    fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
    notes.push(...dropped.map((d) => `${name}: dropped ${d}`));
  }
  return notes;
}

if (isMain(import.meta)) {
  try {
    if (process.argv.length < 3) throw new Error("usage: check-keeper-state.mjs <directory> [more directories]");
    for (const dir of process.argv.slice(2)) for (const note of cleanDirectory(dir)) console.log(`::warning title=Keeper state::${note}`);
    console.log("Keeper state checked");
  } catch (e) {
    console.error("::error title=Keeper state::" + safe(e.message, 300) + ". The keeper did not run. How to repair it: docs/run-the-bot.md");
    process.exit(1);
  }
}
