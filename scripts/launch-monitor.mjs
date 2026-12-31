#!/usr/bin/env node
/**
 * Launch-day monitor for OKPad. Read-only: HTTP GET and JSON-RPC reads only.
 * No private key, no paid service, no transaction.
 *
 * Checks:
 *   - https://okpad.family loads
 *   - key API routes return sane JSON
 *   - both public X Layer RPCs answer on chain 196
 *   - V1.6 FeeRouter 0x8F8C14014d215aD892454F93cfbb925073b1B8cF responds
 *   - keeper 0xCAFeE20bDAa14bF896edcecE97C63b22F0eCddEd sent a tx recently
 *     and holds at least the gas reserve (a high balance never fails)
 *
 * Usage:
 *   node scripts/launch-monitor.mjs
 *   node scripts/launch-monitor.mjs --json
 *   node scripts/launch-monitor.mjs --json --out monitor-result.json
 *
 * Exit 0 when every check passed, 1 when any check failed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SITE_URL = "https://okpad.family";
export const RPC_URLS = ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"];
export const FEE_ROUTER = "0x8F8C14014d215aD892454F93cfbb925073b1B8cF";
export const KEEPER = "0xCAFeE20bDAa14bF896edcecE97C63b22F0eCddEd";
export const PLATFORM_TREASURY = "0x3679a78B588e75877017875Da74ea62ea966239A";
export const CHAIN_ID = 196;
/** Same default as keeper minKeeperBalanceWei: 0.0005 OKB. */
export const KEEPER_RESERVE_WEI = 500_000_000_000_000n;
/**
 * The keeper ticks about every 15 minutes but only sends when a payout, fee
 * collect, or buyback is due. 12 hours catches a stopped wallet without
 * alerting on a quiet stretch.
 */
export const KEEPER_TX_MAX_AGE_SEC = 12 * 60 * 60;
export const MIN_BLOCK = 79_646_597n;
export const ISSUE_LABEL = "monitor";
export const ISSUE_TITLE = "Launch monitor: checks failing";

const OWNER_SEL = "0x8da5cb5b";
const TREASURY_SEL = "0xe138818c";
const TIMEOUT_MS = 15_000;
const USER_AGENT = "okpad-launch-monitor";

export function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function hexToBigInt(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) return null;
  return BigInt(value);
}

export function decodeAddressWord(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) return null;
  return "0x" + value.slice(26);
}

export function evaluateSite(status, contentType, body) {
  if (status !== 200) return fail("site", `HTTP ${status}`);
  if (!String(contentType ?? "").toLowerCase().includes("text/html")) {
    return fail("site", `expected HTML, got ${contentType || "no content-type"}`);
  }
  const text = String(body ?? "");
  if (text.length < 200) return fail("site", "HTML body is too short");
  if (!/OKPad/i.test(text)) return fail("site", "HTML does not mention OKPad");
  return pass("site", `HTTP 200, ${text.length} bytes`);
}

export function evaluateSnapshot(status, data) {
  if (status !== 200) return fail("api.snapshot", `HTTP ${status}`);
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("api.snapshot", "body is not an object");
  if (data.chainId !== CHAIN_ID) return fail("api.snapshot", `chainId ${data.chainId} is not ${CHAIN_ID}`);
  if (data.chainKey !== "mainnet") return fail("api.snapshot", `chainKey ${data.chainKey} is not mainnet`);
  if (data.deployed !== true) return fail("api.snapshot", "deployed is not true");
  if (!Array.isArray(data.tokens)) return fail("api.snapshot", "tokens is not an array");
  if (!data.feeRouter || typeof data.feeRouter !== "object") return fail("api.snapshot", "feeRouter is missing");
  if (!isAddress(data.feeRouter.platformTreasury)) return fail("api.snapshot", "feeRouter.platformTreasury is not an address");
  return pass("api.snapshot", `${data.tokens.length} token(s), chain ${data.chainId}`);
}

export function evaluateSiteStatus(status, data) {
  if (status !== 200) return fail("api.site-status", `HTTP ${status}`);
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("api.site-status", "body is not an object");
  if (typeof data.pauseLaunch !== "boolean" || typeof data.pauseBuy !== "boolean") {
    return fail("api.site-status", "pause flags are missing");
  }
  if (typeof data.known !== "boolean") return fail("api.site-status", "known is missing");
  if (typeof data.notice !== "string") return fail("api.site-status", "notice is missing");
  return pass("api.site-status", `known=${data.known}, pauseLaunch=${data.pauseLaunch}, pauseBuy=${data.pauseBuy}`);
}

export function evaluateMetrics(status, data) {
  if (status !== 200) return fail("api.metrics", `HTTP ${status}`);
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("api.metrics", "body is not an object");
  if (typeof data.updatedAt !== "string" || Number.isNaN(Date.parse(data.updatedAt))) {
    return fail("api.metrics", "updatedAt is not a date");
  }
  if (!data.totals || typeof data.totals !== "object") return fail("api.metrics", "totals is missing");
  if (typeof data.totals.launches !== "number" || typeof data.totals.trades !== "number") {
    return fail("api.metrics", "totals.launches or totals.trades is not a number");
  }
  return pass("api.metrics", `updatedAt ${data.updatedAt}`);
}

export function evaluateSearch(status, data) {
  if (status !== 200) return fail("api.search", `HTTP ${status}`);
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("api.search", "body is not an object");
  if (!Array.isArray(data.tokens)) return fail("api.search", "tokens is not an array");
  return pass("api.search", `${data.tokens.length} match(es)`);
}

export function evaluateRpc(url, chainIdHex, blockHex) {
  const name = hostOf(url);
  const chainId = hexToBigInt(chainIdHex);
  const block = hexToBigInt(blockHex);
  if (chainId !== BigInt(CHAIN_ID)) return fail(name, `chain id ${chainIdHex} is not ${CHAIN_ID}`);
  if (block === null || block < MIN_BLOCK) return fail(name, `block ${blockHex} is too low`);
  return pass(name, `chain ${CHAIN_ID}, block ${block}`);
}

export function evaluateFeeRouter(code, ownerWord, treasuryWord) {
  if (typeof code !== "string" || code === "0x" || code.length < 4) {
    return fail("feeRouter", "no bytecode at the V1.6 FeeRouter");
  }
  const owner = decodeAddressWord(ownerWord);
  const treasury = decodeAddressWord(treasuryWord);
  if (!isAddress(owner) || owner === "0x" + "0".repeat(40)) return fail("feeRouter", "owner() did not return an address");
  if (!isAddress(treasury)) return fail("feeRouter", "platformTreasury() did not return an address");
  if (treasury.toLowerCase() !== PLATFORM_TREASURY.toLowerCase()) {
    return fail("feeRouter", `platformTreasury ${treasury} does not match the deployment`);
  }
  return pass("feeRouter", `owner ${owner}, treasury ${treasury}`);
}

export function evaluateKeeperBalance(balanceWei, reserveWei = KEEPER_RESERVE_WEI) {
  if (typeof balanceWei !== "bigint") return fail("keeper.balance", "balance is not a wei amount");
  if (balanceWei < reserveWei) {
    return fail("keeper.balance", `balance ${balanceWei} wei is below the reserve ${reserveWei} wei`);
  }
  return pass("keeper.balance", `balance ${balanceWei} wei is at or above the reserve`);
}

export function evaluateKeeperTx({ nonce, lastTxAt, nowSec, maxAgeSec = KEEPER_TX_MAX_AGE_SEC }) {
  if (!Number.isInteger(nonce) || nonce < 0) return fail("keeper.tx", "nonce is missing");
  if (nonce === 0) return fail("keeper.tx", "keeper has never sent a transaction");
  if (!Number.isInteger(lastTxAt) || lastTxAt <= 0) return fail("keeper.tx", "last transaction time is missing");
  const age = nowSec - lastTxAt;
  if (age > maxAgeSec) {
    return fail("keeper.tx", `last keeper tx is ${age}s old, older than ${maxAgeSec}s`);
  }
  if (age < -120) return fail("keeper.tx", "last keeper tx timestamp is in the future");
  return pass("keeper.tx", `nonce ${nonce}, last tx ${age}s ago`);
}

export function summarize(checks) {
  const failed = checks.filter((c) => !c.ok);
  return {
    ok: failed.length === 0,
    checkedAt: new Date().toISOString(),
    failed: failed.map((c) => c.name),
    checks,
  };
}

export function formatReport(result) {
  const lines = [
    result.ok ? "Launch monitor: all checks passed" : `Launch monitor: ${result.failed.length} check(s) failed`,
    `Checked at ${result.checkedAt}`,
    "",
  ];
  for (const check of result.checks) {
    lines.push(`${check.ok ? "PASS" : "FAIL"}  ${check.name}: ${check.detail}`);
  }
  return lines.join("\n") + "\n";
}

export function issueBody(result, runUrl) {
  const lines = [
    result.ok ? "All launch monitor checks passed." : "One or more launch monitor checks failed.",
    "",
    `Checked at: ${result.checkedAt}`,
  ];
  if (runUrl) lines.push(`Run: ${runUrl}`);
  lines.push("", "```", formatReport(result).trimEnd(), "```");
  return lines.join("\n");
}

/**
 * Decide how to keep a single monitor issue in sync.
 * open/closed items are { number, state, title, body, labels }.
 */
export function planIssueSync(result, issues) {
  const labeled = (issues ?? []).filter((issue) => !issue.pull_request && hasMonitorLabel(issue));
  const open = labeled.filter((issue) => issue.state === "open").sort((a, b) => a.number - b.number);
  const closed = labeled.filter((issue) => issue.state === "closed").sort((a, b) => b.number - a.number);
  const extras = open.slice(1).map((issue) => issue.number);

  if (result.ok) {
    return { action: open.length ? "close" : "none", numbers: open.map((issue) => issue.number), extras: [] };
  }
  if (open.length) {
    return { action: "update", number: open[0].number, extras };
  }
  if (closed.length) {
    return { action: "reopen", number: closed[0].number, extras: [] };
  }
  return { action: "create", extras: [] };
}

export function hasMonitorLabel(issue) {
  const labels = issue?.labels ?? [];
  return labels.some((label) => (typeof label === "string" ? label : label?.name) === ISSUE_LABEL);
}

function pass(name, detail) {
  return { name, ok: true, detail };
}
function fail(name, detail) {
  return { name, ok: false, detail };
}
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

async function fetchWithRetry(url, options = {}, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: { "user-agent": USER_AGENT, ...(options.headers ?? {}) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "follow",
      });
      if ([502, 503, 504].includes(res.status) && attempt < retries) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt === retries) break;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError ?? new Error(`request failed: ${url}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(res) {
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text), text };
  } catch {
    return { status: res.status, data: null, text };
  }
}

export async function rpcCall(url, method, params, fetchImpl = fetchWithRetry) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const parsed = await readJson(res);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!parsed.data || parsed.data.error) throw new Error(parsed.data?.error?.message || "RPC error");
  return parsed.data.result;
}

async function firstRpc(method, params) {
  let lastError;
  for (const url of RPC_URLS) {
    try {
      return { url, result: await rpcCall(url, method, params) };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("no RPC answered");
}

async function nonceAt(block) {
  const tag = "0x" + block.toString(16);
  const { result } = await firstRpc("eth_getTransactionCount", [KEEPER, tag]);
  const nonce = hexToBigInt(result);
  if (nonce === null) throw new Error("nonce is not hex");
  return Number(nonce);
}

async function blockTimestamp(block) {
  const { result } = await firstRpc("eth_getBlockByNumber", ["0x" + block.toString(16), false]);
  const ts = hexToBigInt(result?.timestamp);
  if (ts === null) throw new Error("block timestamp is missing");
  return Number(ts);
}

/** First block where the keeper nonce equals `nonce`, then that block's timestamp. */
export async function findLastKeeperTx(nonce, latestBlock) {
  if (nonce <= 0) return { lastTxAt: null, block: null };
  let lo = 1;
  let hi = latestBlock;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const n = await nonceAt(mid);
    if (n >= nonce) hi = mid;
    else lo = mid + 1;
  }
  return { block: lo, lastTxAt: await blockTimestamp(lo) };
}

export async function runChecks() {
  const checks = [];

  try {
    const res = await fetchWithRetry(SITE_URL);
    const body = await res.text();
    checks.push(evaluateSite(res.status, res.headers.get("content-type"), body));
  } catch (err) {
    checks.push(fail("site", err instanceof Error ? err.message : String(err)));
  }

  const apiChecks = [
    ["api.snapshot", `${SITE_URL}/api/snapshot?chain=mainnet`, evaluateSnapshot],
    ["api.site-status", `${SITE_URL}/api/site-status`, evaluateSiteStatus],
    ["api.metrics", `${SITE_URL}/api/metrics?chain=mainnet`, evaluateMetrics],
    ["api.search", `${SITE_URL}/api/search?q=ok`, evaluateSearch],
  ];
  for (const [name, url, evaluate] of apiChecks) {
    try {
      const res = await fetchWithRetry(url);
      const parsed = await readJson(res);
      checks.push(evaluate(parsed.status, parsed.data));
    } catch (err) {
      checks.push(fail(name, err instanceof Error ? err.message : String(err)));
    }
  }

  let latestBlock = null;
  let latestTs = null;
  for (const url of RPC_URLS) {
    try {
      const chainId = await rpcCall(url, "eth_chainId", []);
      const blockHex = await rpcCall(url, "eth_blockNumber", []);
      checks.push(evaluateRpc(url, chainId, blockHex));
      const block = hexToBigInt(blockHex);
      if (block !== null && (latestBlock === null || Number(block) > latestBlock)) latestBlock = Number(block);
    } catch (err) {
      checks.push(fail(`rpc.${hostOf(url)}`, err instanceof Error ? err.message : String(err)));
    }
  }

  try {
    const code = (await firstRpc("eth_getCode", [FEE_ROUTER, "latest"])).result;
    const owner = (await firstRpc("eth_call", [{ to: FEE_ROUTER, data: OWNER_SEL }, "latest"])).result;
    const treasury = (await firstRpc("eth_call", [{ to: FEE_ROUTER, data: TREASURY_SEL }, "latest"])).result;
    checks.push(evaluateFeeRouter(code, owner, treasury));
  } catch (err) {
    checks.push(fail("feeRouter", err instanceof Error ? err.message : String(err)));
  }

  try {
    const balanceHex = (await firstRpc("eth_getBalance", [KEEPER, "latest"])).result;
    const balance = hexToBigInt(balanceHex);
    checks.push(evaluateKeeperBalance(balance));
  } catch (err) {
    checks.push(fail("keeper.balance", err instanceof Error ? err.message : String(err)));
  }

  try {
    const nonceHex = (await firstRpc("eth_getTransactionCount", [KEEPER, "latest"])).result;
    const nonce = Number(hexToBigInt(nonceHex));
    if (latestBlock === null) throw new Error("no RPC returned a block number");
    latestTs = await blockTimestamp(latestBlock);
    const last = await findLastKeeperTx(nonce, latestBlock);
    checks.push(evaluateKeeperTx({ nonce, lastTxAt: last.lastTxAt, nowSec: latestTs }));
  } catch (err) {
    checks.push(fail("keeper.tx", err instanceof Error ? err.message : String(err)));
  }

  return summarize(checks);
}

function parseArgs(argv) {
  const out = { json: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") out.json = true;
    else if (argv[i] === "--out") out.out = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return out;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
  if (args.help) {
    console.log("Usage: node scripts/launch-monitor.mjs [--json] [--out file]");
    return;
  }
  const result = await runChecks();
  const text = args.json ? JSON.stringify(result, null, 2) + "\n" : formatReport(result);
  if (args.out) fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + "\n");
  process.stdout.write(text);
  process.exit(result.ok ? 0 : 1);
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
