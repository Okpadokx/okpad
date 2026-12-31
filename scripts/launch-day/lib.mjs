/**
 * Shared helpers for the launch-day scripts. Node 20+, no extra packages.
 * View calls use JSON-RPC. Writes are only allowed against a local anvil fork.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const CHAIN_ID = 196;
export const OWNER = "0x448311052223c8B090e9f5d0D5E33881f3AE97af";
export const ZERO = "0x0000000000000000000000000000000000000000";
export const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
export const POOL_FEE = 10_000;
/** Preset-0 launch price when the launch token is Uniswap token0. From DirectLaunchFactory._range. */
export const PRESET0_SQRT_PRICE_TOKEN0 = 14160672437088442034756227n;
/** Preset-0 launch price when the launch token is Uniswap token1. From DirectLaunchFactory._range. */
export const PRESET0_SQRT_PRICE_TOKEN1 = 443254932399781146543600852788155n;
export const DEFAULT_RPC = "https://rpc.xlayer.tech";
export const DEFAULT_SITE = "https://okpad.family";

export const CONTRACTS = {
  DirectLaunchFactory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  FeeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF",
  LpLocker: "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64",
  TaxRouter: "0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D",
};

export const SEL = {
  owner: "0x8da5cb5b",
  mainToken: "0x3fc15f15",
  mainTokenLocked: "0x47c11372",
  pendingBuybackOKB: "0x110aa907",
  launchFeeOKB: "0x9a0172cd",
  isLaunchToken: "0xa5e7afc0",
  quoteOf: "0xcab1ef67",
  wokb: "0xed8be217",
  setAndLockMainToken: "0xfc6d1145",
  launch: "0xca0702eb",
  predictToken: "0xd747daad",
  v3Factory: "0x7c887c59",
  getPool: "0x1698ee82",
  slot0: "0x3850c7bd",
  buyWithOkb: "0xe09333ba",
  collectFeesForToken: "0x9dfd6bb7",
  positionOf: "0xfd2d39c5",
  wiringLocked: "0x9898f1ca",
};

export const TOPIC = {
  tokenLaunched: "0x960117d9fa918d6b1620adc356dd137a62564c22bf2a785e1a96cb5985bbfcb5",
  mainTokenLocked: "0xc2f27773aed691370c0f03157956eed69b4dd77d34c15b10048b430d1250953c",
  buybackAccumulated: "0x8f27692d67ba88645489716d6b8968817d4d150eb0995f0d0f5ff93de8c94d86",
  feeRouted: "0xbcc069bd1670e88d2e22de1f13aa4b1038711b4b2f7f2aeb353e3f864dcf4528",
};

export const ERR = {
  OwnableUnauthorizedAccount: "0x118cdaa7",
  MainTokenAlreadyLocked: "0x4a171d60",
  InvalidMainToken: "0xde746550",
  QuoteMismatch: "0x3acea3d4",
  PoolPriceMismatch: "0x34c45899",
};

export function checksum(addr) {
  return String(addr || "").toLowerCase();
}

export function sameAddr(a, b) {
  return checksum(a) === checksum(b);
}

export function isAddress(value) {
  return /^0x[0-9a-fA-F]{40}$/.test(String(value || ""));
}

export function padAddr(addr) {
  return checksum(addr).replace(/^0x/, "").padStart(64, "0");
}

export function padUint(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

export function decodeAddr(hex) {
  if (!hex || hex === "0x") return ZERO;
  return "0x" + hex.slice(-40).toLowerCase();
}

export function decodeUint(hex) {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

export function decodeBool(hex) {
  return decodeUint(hex) !== 0n;
}

export function encodeAddressCall(selector, addr) {
  return selector + padAddr(addr);
}

export function isLocalRpc(url) {
  try {
    const u = new URL(url);
    return u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1";
  } catch {
    return false;
  }
}

export function option(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i === -1) return fallback;
  const next = argv[i + 1];
  if (!next || next.startsWith("--")) return true;
  return next;
}

export function hasFlag(argv, name) {
  return argv.includes(name);
}

let rpcId = 1;
export async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} for ${method}`);
  const body = await res.json();
  if (body.error) {
    const err = new Error(`RPC error (${method}): ${body.error.message}`);
    err.rpc = body.error;
    throw err;
  }
  return body.result;
}

export async function ethCall(url, to, data, from) {
  const tx = { to, data };
  if (from) tx.from = from;
  return rpc(url, "eth_call", [tx, "latest"]);
}

export async function ethCallResult(url, to, data, from) {
  try {
    const result = await ethCall(url, to, data, from);
    return { ok: true, result };
  } catch (e) {
    const dataHex = e.rpc?.data || e.rpc?.data?.data || "";
    return { ok: false, error: e, data: typeof dataHex === "string" ? dataHex : "" };
  }
}

export function revertSelector(data) {
  if (!data || data === "0x") return "";
  return data.slice(0, 10).toLowerCase();
}

/** True when eth_call returned a 4-byte contract revert selector. Transport and empty errors are not reverts. */
export function isContractRevert(call) {
  if (!call || call.ok) return false;
  return /^0x[0-9a-f]{8}$/.test(revertSelector(call.data));
}

/**
 * After the main token is locked, pokeBuyback may succeed or revert for a later
 * guard (cooldown, TWAP, threshold). It must not revert MainTokenNotLocked, and
 * a failed RPC call with no revert data must fail the check.
 */
export function buybackPathReady(call, mainTokenNotLockedSelector) {
  if (call?.ok) return true;
  if (!isContractRevert(call)) return false;
  return revertSelector(call.data) !== String(mainTokenNotLockedSelector || "").toLowerCase();
}

export async function readLaunchState(url) {
  const fee = CONTRACTS.FeeRouter;
  const factory = CONTRACTS.DirectLaunchFactory;
  const [
    chainIdHex,
    owner,
    factoryOwner,
    mainToken,
    mainTokenLocked,
    pendingBuybackOKB,
    wiringLocked,
    launchFeeOKB,
    wokb,
  ] = await Promise.all([
    rpc(url, "eth_chainId"),
    ethCall(url, fee, SEL.owner).then(decodeAddr),
    ethCall(url, factory, SEL.owner).then(decodeAddr),
    ethCall(url, fee, SEL.mainToken).then(decodeAddr),
    ethCall(url, fee, SEL.mainTokenLocked).then(decodeBool),
    ethCall(url, fee, SEL.pendingBuybackOKB).then(decodeUint),
    ethCall(url, fee, SEL.wiringLocked).then(decodeBool),
    ethCall(url, factory, SEL.launchFeeOKB).then(decodeUint),
    ethCall(url, factory, SEL.wokb).then(decodeAddr),
  ]);
  return {
    chainId: Number(BigInt(chainIdHex)),
    owner,
    factoryOwner,
    mainToken,
    mainTokenLocked,
    pendingBuybackOKB,
    wiringLocked,
    launchFeeOKB,
    wokb,
  };
}

export async function readTokenMeta(url, token) {
  const factory = CONTRACTS.DirectLaunchFactory;
  const [isLaunch, quote] = await Promise.all([
    ethCall(url, factory, encodeAddressCall(SEL.isLaunchToken, token)).then(decodeBool),
    ethCall(url, factory, encodeAddressCall(SEL.quoteOf, token)).then(decodeAddr),
  ]);
  return { isLaunch, quote };
}

export function findAnvil() {
  const candidates = [
    process.env.ANVIL_PATH,
    "anvil",
    path.join(process.env.HOME || "", ".foundry/bin/anvil"),
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === "anvil") return c;
    if (fs.existsSync(c)) return c;
  }
  return "anvil";
}

export async function waitForRpc(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const id = await rpc(url, "eth_chainId");
      if (id) return id;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`RPC ${url} did not become ready`);
}

export function startAnvilFork({ forkUrl, port, logFile }) {
  const anvil = findAnvil();
  const out = fs.openSync(logFile, "w");
  const child = spawn(
    anvil,
    [
      "--fork-url",
      forkUrl,
      "--chain-id",
      String(CHAIN_ID),
      "--port",
      String(port),
      "--hardfork",
      "cancun",
      "--gas-limit",
      "60000000",
      "--silent",
    ],
    { stdio: ["ignore", out, out] },
  );
  return child;
}

export async function fetchText(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      const text = await res.text();
      last = { status: res.status, text, url: res.url };
      if (res.status < 500) return last;
    } catch (e) {
      last = { status: 0, text: String(e.message || e), url };
    }
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return last;
}

export function siteShowsToken(html, token) {
  const needle = checksum(token).replace(/^0x/, "");
  return html.toLowerCase().includes(needle);
}

export function encodeGetPool(tokenA, tokenB, fee = POOL_FEE) {
  return SEL.getPool + padAddr(tokenA) + padAddr(tokenB) + padUint(fee);
}

/** Preset-0 WOKB launch price the factory will require for this token address. */
export function expectedPreset0SqrtPrice(token, quote = WOKB) {
  return checksum(token) < checksum(quote) ? PRESET0_SQRT_PRICE_TOKEN0 : PRESET0_SQRT_PRICE_TOKEN1;
}

/**
 * A predicted launch is blocked when its 1% WOKB pool already exists.
 * A live price other than the preset-0 launch price would revert PoolPriceMismatch.
 */
export function launchPoolGuard({ pool, liveSqrtPriceX96, expectedSqrtPriceX96 }) {
  if (!pool || sameAddr(pool, ZERO)) {
    return { blocked: false, reason: "no pool", wouldRevertPoolPriceMismatch: false };
  }
  const priceMismatch =
    liveSqrtPriceX96 != null && expectedSqrtPriceX96 != null && BigInt(liveSqrtPriceX96) !== BigInt(expectedSqrtPriceX96);
  return {
    blocked: true,
    reason: priceMismatch ? "PoolPriceMismatch" : "pool already exists",
    wouldRevertPoolPriceMismatch: priceMismatch,
  };
}

export async function readLaunchPoolGuard(url, predictedToken, quote = WOKB) {
  const v3Factory = decodeAddr(await ethCall(url, CONTRACTS.DirectLaunchFactory, SEL.v3Factory));
  const pool = decodeAddr(await ethCall(url, v3Factory, encodeGetPool(predictedToken, quote, POOL_FEE)));
  const expectedSqrtPriceX96 = expectedPreset0SqrtPrice(predictedToken, quote);
  let liveSqrtPriceX96 = null;
  if (!sameAddr(pool, ZERO)) {
    const slot0 = await ethCall(url, pool, SEL.slot0);
    liveSqrtPriceX96 = decodeUint("0x" + String(slot0).replace(/^0x/, "").slice(0, 64));
  }
  return {
    v3Factory,
    pool,
    liveSqrtPriceX96,
    expectedSqrtPriceX96,
    ...launchPoolGuard({ pool, liveSqrtPriceX96, expectedSqrtPriceX96 }),
  };
}
