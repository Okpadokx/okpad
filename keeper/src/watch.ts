/**
 * Read-only security watcher.
 *
 * Each run reads the live contracts, compares them with the last run, and sends anything unexpected through
 * the keeper's alert channel (KEEPER_ALERT_WEBHOOK_URL, see alerts.ts). It has no private key and sends no
 * transactions, so it can run anywhere.
 *
 * One-off changes (ownership, settings, main token, launches off or on, large fee movements, fast keeper
 * spending) alert every time. Lasting problems (a balance below what is owed, changed bytecode, low keeper
 * balance) alert once per KEEPER_ALERT_COOLDOWN_SECONDS until they clear.
 *
 * Exit code: 0 when quiet, 1 when anything serious was found or the check itself failed. A red run is a second
 * signal in case the webhook is missing or broken.
 *
 * Settings: KEEPER_WATCH_MANIFESTS (comma-separated deployment files), KEEPER_WATCH_STATE_PATH,
 * KEEPER_WATCH_KEEPER_ADDRESS (the bot's public address), KEEPER_WATCH_MAX_SPEND_WEI_PER_HOUR,
 * KEEPER_LOW_BALANCE_WARN_WEI, KEEPER_RPC_URLS.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress, type Address } from "viem";
import { Alerter, loadAlertConfig, type AlertKind, type AlertStateSnapshot } from "./alerts.js";
import { CHAIN_ID, DEFAULT_RPC_URLS, WOKB } from "./config.js";
import { RpcClient } from "./rpc.js";
import { loadSuites, SuiteReader, type AdminEvent, type SuiteReading, type TokenRecord, type WatchSuite } from "./watchChain.js";

export const WATCH_STATE_VERSION = 1;
/** Blocks behind the head, so a short reorg or a lagging RPC does not cause a false alert. */
const CONFIRMATIONS = 5n;
/** Most blocks of admin events read in one run (about 5.5 hours). A longer gap is reported, not hidden. */
export const MAX_EVENT_BLOCKS = 20_000n;

export interface SuiteState {
  settings: Record<string, string>;
  codeHashes: Record<string, string>;
  tokens: Record<string, TokenRecord>;
  feeBalances: Record<string, string>;
  feeFloors: Record<string, string>;
  lastBlock: string;
}

export interface WatchState {
  version: number;
  chainId: number;
  suites: Record<string, SuiteState>;
  keeper: { address: string; balance: string; at: number } | null;
  alerts: AlertStateSnapshot;
}

export interface Finding {
  kind: AlertKind;
  message: string;
  /** Serious findings make the run exit non-zero. */
  serious: boolean;
  /** Lasting conditions use the alert cooldown and report when they clear. */
  lasting?: boolean;
}

export const LASTING_KINDS: readonly AlertKind[] = ["shortfall", "bytecode", "treasury_or_keeper", "low_balance"];

export function emptyWatchState(): WatchState {
  return { version: WATCH_STATE_VERSION, chainId: CHAIN_ID, suites: {}, keeper: null, alerts: { consecutiveFailures: 0, active: {} } };
}

export function loadWatchState(path: string): WatchState {
  if (!existsSync(path)) return emptyWatchState();
  const s = JSON.parse(readFileSync(path, "utf8")) as WatchState;
  if (s.version !== WATCH_STATE_VERSION || s.chainId !== CHAIN_ID) throw new Error(`Unsupported watch state in ${path}`);
  return s;
}

export function saveWatchState(path: string, state: WatchState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + ".tmp", JSON.stringify(state, null, 2) + "\n");
  renameSync(path + ".tmp", path);
}

function kindOfSetting(key: string): AlertKind {
  if (/\.(owner|pendingOwner)$/.test(key)) return "ownership";
  if (key.startsWith("FeeRouter.mainToken")) return "main_token";
  if (/^quote .* allowed$/.test(key)) return "launches";
  return "admin_setting";
}

function describeSetting(key: string, before: string | undefined, after: string | undefined): string {
  if (key.endsWith(".pendingOwner")) {
    const contract = key.split(".")[0];
    return /^0x0{40}$/.test(after ?? "") ? `${contract}: no ownership transfer is pending any more` : `${contract}: ownership transfer STARTED to ${after}`;
  }
  if (key.endsWith(".owner")) return `${key.split(".")[0]}: owner CHANGED from ${before} to ${after}`;
  const quote = /^quote (0x\w+) allowed$/.exec(key)?.[1];
  if (quote) return `new launches against ${quote === WOKB ? "OKB" : quote} are now ${after === "true" ? "ON" : "OFF"}`;
  return `${key}: ${before ?? "(not set)"} -> ${after ?? "(gone)"}`;
}

const EVENT_KIND: Record<string, AlertKind> = {
  OwnershipTransferStarted: "ownership",
  OwnershipTransferred: "ownership",
  MainTokenLocked: "main_token",
};

/** Compares one suite with its last run. Pure, so every rule is easy to test. */
export function compareSuite(suite: WatchSuite, before: SuiteState | undefined, now: SuiteReading, events: AdminEvent[]): Finding[] {
  const found: Finding[] = [];
  const add = (kind: AlertKind, message: string, serious = true, lasting = false) =>
    found.push({ kind, message: `[${suite.label}] ${message}`, serious, lasting });

  // Fixed facts, checked against the manifest even on the first run.
  const c = suite.contracts;
  const expected: [string, string | null | undefined][] = [
    ["FeeRouter.platformTreasury", suite.treasury],
    ["FeeRouter.factory", c.DirectLaunchFactory],
    ["FeeRouter.locker", c.LpLocker],
    ["FeeRouter.taxRouter", c.TaxRouter],
    ["LpLocker.factory", c.DirectLaunchFactory],
    ["LaunchpadTokenDeployer.factory", c.LaunchpadTokenDeployer ? c.DirectLaunchFactory : null],
    ["DirectLaunchFactory.dividendFactory", c.HolderDividendFactory],
    ["HolderDividendFactory.taxRouter", c.TaxRouter],
  ];
  for (const [key, want] of expected) {
    if (want && now.settings[key]?.toLowerCase() !== want.toLowerCase()) {
      add("treasury_or_keeper", `${key} is ${now.settings[key] ?? "unreadable"}, expected ${want}`, true, true);
    }
  }
  for (const s of now.shortfalls) add("shortfall", `${s.what} holds ${s.has} but owes ${s.owes}`, true, true);
  for (const [name, hash] of Object.entries(now.codeHashes)) {
    const was = before?.codeHashes[name];
    if (was && was !== hash) add("bytecode", `${name} code changed (${was} -> ${hash})`, true, true);
  }

  if (!before) {
    const owners = [...new Set(Object.entries(now.settings).filter(([k]) => k.endsWith(".owner")).map(([, v]) => v))];
    add("watch_started", `watching from now. Owner: ${owners.join(", ")}. Main token: ${now.settings["FeeRouter.mainToken"]}. Check these are right.`, false);
    return found;
  }

  for (const key of [...new Set([...Object.keys(before.settings), ...Object.keys(now.settings)])].sort()) {
    const was = before.settings[key];
    const is = now.settings[key];
    if (was !== is) add(kindOfSetting(key), describeSetting(key, was, is));
  }
  const on = (s: Record<string, string>) => Object.entries(s).filter(([k, v]) => /^quote .* allowed$/.test(k) && v === "true").length;
  if (on(before.settings) > 0 && on(now.settings) === 0) add("launches", "ALL new launches are now OFF. Existing tokens still trade.");
  if (on(before.settings) === 0 && on(now.settings) > 0) add("launches", "new launches are ON again");

  // Events carry the transaction hash and also catch a change that was undone between two runs.
  for (const e of events) {
    const args = Object.entries(e.args).map(([k, v]) => `${k}=${v}`).join(", ");
    add(EVENT_KIND[e.name] ?? "admin_setting", `${e.contract} ${e.name}(${args}) in tx ${e.tx}`);
  }

  for (const [asset, value] of Object.entries(now.feeBalances)) {
    const was = before.feeBalances[asset];
    if (was === undefined) continue;
    const a = BigInt(was);
    const b = BigInt(value);
    const move = a > b ? a - b : b - a;
    // Last run's floor, so changing a quote's sizes cannot hide the movement in the same run.
    const floor = BigInt(before.feeFloors[asset] ?? now.feeFloors[asset] ?? "1");
    if (move >= floor && move * 2n >= a) add("fee_movement", `FeeRouter ${asset} went ${b < a ? "down" : "up"} from ${a} to ${b} since the last run`, false);
  }
  return found;
}

export function compareKeeper(
  before: WatchState["keeper"],
  address: Address,
  balance: bigint,
  now: number,
  lowWei: bigint,
  maxSpendPerHour: bigint,
): Finding[] {
  const found: Finding[] = [];
  if (balance < lowWei) {
    found.push({ kind: "low_balance", message: `keeper wallet ${address} is low (${balance} wei); refill soon`, serious: false, lasting: true });
  }
  if (!before) return found;
  if (before.address !== address) {
    found.push({ kind: "ownership", message: `watched keeper wallet changed from ${before.address} to ${address}`, serious: true });
    return found;
  }
  const spent = BigInt(before.balance) - balance;
  // At least one hour's allowance, so two runs close together do not trip on one ordinary payout.
  const ms = BigInt(Math.max(now - before.at, 3_600_000));
  if (spent * 3_600_000n > maxSpendPerHour * ms) {
    found.push({ kind: "keeper_spend", message: `keeper wallet ${address} spent ${spent} wei since the last run, faster than ${maxSpendPerHour} wei per hour`, serious: true });
  }
  return found;
}

/** One message per kind: one-off findings always go out, lasting ones follow the cooldown and clear by themselves. */
export async function deliver(findings: Finding[], alerter: Alerter, oneOff: Alerter): Promise<void> {
  // Discord refuses messages over 2,000 characters, and a refused alert would be a lost alert.
  const join = (list: Finding[]) => {
    let out = "";
    for (const [i, f] of list.entries()) {
      if (out.length + f.message.length > 1_700) return `${out}\n... and ${list.length - i} more, see the run log`.trim().slice(0, 1_900);
      out += (i > 0 ? "\n" : "") + f.message;
    }
    return out;
  };
  for (const kind of new Set(findings.filter((f) => !f.lasting).map((f) => f.kind))) {
    await oneOff.alert(kind, join(findings.filter((f) => !f.lasting && f.kind === kind)));
  }
  for (const kind of LASTING_KINDS) {
    const list = findings.filter((f) => f.lasting && f.kind === kind);
    if (list.length > 0) await alerter.alert(kind, join(list));
    else await alerter.clear(kind);
  }
}

export interface WatchConfig {
  manifests: string[];
  statePath: string;
  rpcUrls: string[];
  keeper: Address | null;
  lowWei: bigint;
  maxSpendPerHour: bigint;
}

export function loadWatchConfig(env: Record<string, string | undefined>): WatchConfig {
  const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const deployments = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "deployments");
  const manifests = list(env.KEEPER_WATCH_MANIFESTS);
  const keeper = env.KEEPER_WATCH_KEEPER_ADDRESS?.trim();
  if (keeper && !isAddress(keeper)) throw new Error("KEEPER_WATCH_KEEPER_ADDRESS is not an address");
  const urls = list(env.KEEPER_RPC_URLS);
  return {
    // xlayer-196-v1-6.json exists between the V1.6 deployment and the switch of the main manifest.
    manifests: manifests.length > 0 ? manifests : [resolve(deployments, "xlayer-196.json"), resolve(deployments, "xlayer-196-v1-6.json")],
    statePath: env.KEEPER_WATCH_STATE_PATH?.trim() || "keeper-data/watch-state.json",
    rpcUrls: urls.length > 0 ? urls : DEFAULT_RPC_URLS,
    keeper: keeper ? getAddress(keeper) : null,
    lowWei: BigInt(env.KEEPER_LOW_BALANCE_WARN_WEI?.trim() || "2000000000000000"),
    maxSpendPerHour: BigInt(env.KEEPER_WATCH_MAX_SPEND_WEI_PER_HOUR?.trim() || "10000000000000000"),
  };
}

export async function watchOnce(
  rpc: RpcClient,
  suites: WatchSuite[],
  state: WatchState,
  cfg: Pick<WatchConfig, "keeper" | "lowWei" | "maxSpendPerHour">,
  now = Date.now(),
): Promise<{ state: WatchState; findings: Finding[] }> {
  const chainId = await rpc.chainId();
  if (chainId !== CHAIN_ID) throw new Error(`RPC is on chain ${chainId}, expected ${CHAIN_ID}`);
  const head = await rpc.blockNumber();
  const block = head > CONFIRMATIONS ? head - CONFIRMATIONS : head;
  const findings: Finding[] = [];
  const next: WatchState = { ...state, suites: { ...state.suites } };

  for (const suite of suites) {
    const key = suite.contracts.DirectLaunchFactory!.toLowerCase();
    const before = state.suites[key];
    // An RPC that is behind the last run would make old values look like changes.
    if (before && BigInt(before.lastBlock) > block) throw new Error(`RPC is behind the last run (${block} < ${before.lastBlock})`);
    const reader = new SuiteReader(rpc, suite, block);
    const reading = await reader.run(before?.tokens ?? {});
    let events: AdminEvent[] = [];
    if (before) {
      const from = BigInt(before.lastBlock) + 1n;
      const start = block - from > MAX_EVENT_BLOCKS ? block - MAX_EVENT_BLOCKS : from;
      if (start !== from) {
        findings.push({ kind: "watch_gap", message: `[${suite.label}] no watch between blocks ${from} and ${start - 1n}; settings were still compared, but changes made and undone there are not listed`, serious: false });
      }
      events = await reader.adminEvents(start);
    }
    findings.push(...compareSuite(suite, before, reading, events));
    next.suites[key] = {
      settings: reading.settings,
      // Keep the first hash seen, so a changed contract keeps alerting until someone looks.
      codeHashes: { ...reading.codeHashes, ...before?.codeHashes },
      tokens: reading.tokens,
      feeBalances: reading.feeBalances,
      feeFloors: reading.feeFloors,
      lastBlock: block.toString(),
    };
  }

  if (cfg.keeper) {
    const balance = await rpc.getBalance(cfg.keeper, block);
    findings.push(...compareKeeper(state.keeper, cfg.keeper, balance, now, cfg.lowWei, cfg.maxSpendPerHour));
    next.keeper = { address: cfg.keeper, balance: balance.toString(), at: now };
  }
  return { state: next, findings };
}

async function main(): Promise<void> {
  const log = (m: string) => console.error(m);
  const cfg = loadWatchConfig(process.env);
  const alertCfg = loadAlertConfig(process.env, cfg.statePath);
  const state = loadWatchState(cfg.statePath);
  const alerter = new Alerter(alertCfg, log, undefined, undefined, state.alerts);
  const rpc = new RpcClient({ urls: cfg.rpcUrls, log });
  if (!alertCfg.webhookUrl) log("KEEPER_ALERT_WEBHOOK_URL is not set: findings only appear in this log and as a red run");
  if (!cfg.keeper) log("KEEPER_WATCH_KEEPER_ADDRESS is not set: the keeper wallet is not watched");

  let result;
  try {
    result = await watchOnce(rpc, loadSuites(cfg.manifests), state, cfg);
  } catch (error) {
    // Keep the old readings, so the next good run compares against them.
    await alerter.recordFailure("security watch: " + (error instanceof Error ? error.message : String(error)));
    saveWatchState(cfg.statePath, { ...state, alerts: alerter.snapshot() });
    throw error;
  }
  alerter.consecutiveFailures = 0;
  await alerter.clear("repeated_failure");
  for (const f of result.findings) log(`${f.serious ? "SERIOUS" : "note"} ${f.kind}: ${f.message}`);
  await deliver(result.findings, alerter, new Alerter(alertCfg, log));
  saveWatchState(cfg.statePath, { ...result.state, alerts: alerter.snapshot() });
  if (result.findings.length === 0) log("watch: nothing changed");
  process.exitCode = result.findings.some((f) => f.serious) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
