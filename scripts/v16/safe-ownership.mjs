/**
 * Shared helpers for moving V1.5 and V1.6 ownership to a Safe on a local anvil fork of X Layer 196.
 * Addresses come only from deployments/xlayer-196.json. Nothing here talks to a live RPC unless the
 * caller asks for a read-only check.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CHAIN_ID = 196;
export const ZERO = "0x" + "0".repeat(40);
export const LIVE_RPC_HOSTS = new Set(["rpc.xlayer.tech", "xlayerrpc.okx.com"]);
export const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export const OWNABLE = [
  "DirectLaunchFactory",
  "FeeRouter",
  "LpLocker",
  "LaunchpadTokenDeployer",
  "HolderDividendFactory",
];

const SELECTOR = {
  owner: "0x8da5cb5b",
  pendingOwner: "0xe30c3978",
  transferOwnership: "0xf2fde38b",
  acceptOwnership: "0x79ba5097",
  getThreshold: "0xe75235b8",
};

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function repoRoot() {
  return REPO_ROOT;
}

export function checksum(addr) {
  if (typeof addr !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    throw new Error(`not an address: ${addr}`);
  }
  return addr.toLowerCase();
}

export function sameAddr(a, b) {
  return checksum(a) === checksum(b);
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--rpc") out.rpc = argv[++i];
    else if (a.startsWith("--rpc=")) out.rpc = a.slice(6);
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a.startsWith("-")) throw new Error(`unknown option ${a}`);
    else out._.push(a);
  }
  return out;
}

export function rpcUrlFrom(args) {
  return args.rpc || process.env.RPC_URL || "";
}

export function hostnameOf(rpcUrl) {
  return new URL(rpcUrl).hostname;
}

export function isLocalRpc(rpcUrl) {
  try {
    return LOCAL_HOSTS.has(hostnameOf(rpcUrl));
  } catch {
    return false;
  }
}

export function isLiveRpc(rpcUrl) {
  try {
    return LIVE_RPC_HOSTS.has(hostnameOf(rpcUrl));
  } catch {
    return false;
  }
}

export function loadManifest(manifestPath = path.join(REPO_ROOT, "deployments/xlayer-196.json")) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.chainId !== CHAIN_ID) throw new Error(`manifest chainId is ${manifest.chainId}, expected ${CHAIN_ID}`);
  return manifest;
}

export function currentOwner(manifestPath) {
  const owner = loadManifest(manifestPath).deployer;
  if (!owner) throw new Error("manifest is missing deployer");
  return checksum(owner);
}

export function loadTargets(manifestPath = path.join(REPO_ROOT, "deployments/xlayer-196.json")) {
  const manifest = loadManifest(manifestPath);
  const v16 = manifest.contracts;
  const v15 = manifest.previousV1_5?.contracts;
  if (!v16 || !v15) throw new Error("manifest is missing V1.6 contracts or previousV1_5");
  const rows = [];
  for (const version of ["1.6", "1.5"]) {
    const contracts = version === "1.6" ? v16 : v15;
    for (const name of OWNABLE) {
      const address = contracts[name];
      if (!address) throw new Error(`${name} missing from V${version} record`);
      rows.push({ version, name, address: checksum(address) });
    }
  }
  return rows;
}

export function rpcClient(url) {
  let id = 0;
  return async (method, params = []) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status} for ${method}`);
    const body = await res.json();
    if (body.error) {
      const err = new Error(body.error.message || JSON.stringify(body.error));
      err.rpc = body.error;
      throw err;
    }
    return body.result;
  };
}

function padAddr(addr) {
  return checksum(addr).slice(2).padStart(64, "0");
}

function decodeAddress(data) {
  // ABI-encoded addresses occupy one 32-byte word, with zero high bytes.
  if (typeof data !== "string" || !/^0x0{24}[0-9a-fA-F]{40}$/.test(data)) {
    throw new Error("invalid address eth_call result");
  }
  return checksum("0x" + data.slice(-40));
}

function decodeUint(data) {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(data)) {
    throw new Error("invalid uint eth_call result");
  }
  return BigInt(data);
}

export async function ethCall(rpc, to, data) {
  return rpc("eth_call", [{ to, data }, "latest"]);
}

export async function readOwner(rpc, address) {
  return decodeAddress(await ethCall(rpc, address, SELECTOR.owner));
}

export async function readPendingOwner(rpc, address) {
  // A failed read on a known two-step contract must stop the rehearsal.
  return decodeAddress(await ethCall(rpc, address, SELECTOR.pendingOwner));
}

export async function readThreshold(rpc, safe) {
  return decodeUint(await ethCall(rpc, safe, SELECTOR.getThreshold));
}

export async function assertAnvilFork(rpc, rpcUrl) {
  if (!rpcUrl) throw new Error("set --rpc or RPC_URL to a local anvil fork");
  if (!isLocalRpc(rpcUrl) || isLiveRpc(rpcUrl)) {
    throw new Error(`refusing non-local RPC ${rpcUrl}: this script runs only on an anvil fork of chain ${CHAIN_ID}`);
  }
  const chain = Number(await rpc("eth_chainId"));
  if (chain !== CHAIN_ID) throw new Error(`wrong network: ${chain}, expected ${CHAIN_ID}`);
  const version = String(await rpc("web3_clientVersion"));
  if (!/^anvil\b/i.test(version.trim())) throw new Error(`RPC is not anvil: ${version}`);
}

export async function assertSafe(rpc, safe) {
  const code = await rpc("eth_getCode", [safe, "latest"]);
  if (!code || code === "0x") throw new Error(`Safe ${safe} has no code on this chain`);
  const threshold = await readThreshold(rpc, safe);
  if (threshold < 2n) throw new Error(`Safe ${safe} threshold is ${threshold}, need at least 2`);
  return threshold;
}

export async function sendFrom(rpc, from, to, data) {
  await rpc("anvil_impersonateAccount", [from]);
  await rpc("anvil_setBalance", [from, "0x56BC75E2D63100000"]);
  const hash = await rpc("eth_sendTransaction", [{ from, to, data, gas: "0x493e0" }]);
  for (let i = 0; i < 50; i++) {
    const receipt = await rpc("eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error(`transaction ${hash} failed`);
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no receipt for ${hash}`);
}

export function transferData(safe) {
  return SELECTOR.transferOwnership + padAddr(safe);
}

export function acceptData() {
  return SELECTOR.acceptOwnership;
}

/** V1.5 uses one-step ownership except for HolderDividendFactory. V1.6 uses two steps. */
export function isTwoStepTarget(target) {
  if (!OWNABLE.includes(target.name) || !["1.5", "1.6"].includes(target.version)) {
    throw new Error("unknown ownership target");
  }
  return target.version === "1.6" || target.name === "HolderDividendFactory";
}

/**
 * Validate every target before the rehearsal sends its first transaction.
 * A pending Safe must never authorize accepting ownership from an unexpected owner.
 */
export function planOwnershipTransfers(rows, ownerNow, safe) {
  return rows.map((row) => {
    const current = sameAddr(row.owner, ownerNow);
    const alreadySafe = sameAddr(row.owner, safe);
    if (!current && !alreadySafe) {
      throw new Error(`V${row.version} ${row.name} owner is ${row.owner}, expected ${ownerNow} or ${safe}`);
    }
    const pendingSafe = row.twoStep && sameAddr(row.pending, safe);
    const pendingEmpty = !row.twoStep || sameAddr(row.pending, ZERO);
    if (!pendingEmpty && !pendingSafe) {
      throw new Error(`V${row.version} ${row.name} already has a pending owner ${row.pending}`);
    }
    const action = alreadySafe && pendingEmpty ? "skip" : pendingSafe ? "accept" : "transfer";
    return { ...row, action };
  });
}

export async function inspectAll(rpc, targets) {
  const rows = [];
  for (const t of targets) {
    const twoStep = isTwoStepTarget(t);
    const owner = await readOwner(rpc, t.address);
    const pending = twoStep ? await readPendingOwner(rpc, t.address) : null;
    rows.push({ ...t, owner, pending, twoStep });
  }
  return rows;
}
