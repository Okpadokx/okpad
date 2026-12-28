#!/usr/bin/env node
/**
 * Live X Layer Mainnet (Chain 196) on-chain verifier.
 * Zero external dependencies — uses native fetch JSON-RPC calls to verify:
 *   - Chain ID === 196
 *   - Non-empty deployed bytecode on DirectLaunchFactory, FeeRouter, LpLocker, TaxRouter
 *   - Locked wiring (FeeRouter.wiringLocked, FeeRouter.taxRouterLocked, LpLocker.factory)
 *   - tokenCount() >= 6, allowedQuoteCount() === 15, launchFeeOKB() === 0.01 OKB
 *   - LpLocker owns every launched LP NFT via NonfungiblePositionManager.ownerOf()
 *   - mainToken / mainTokenLocked status
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const repoRoot = path.resolve(import.meta.dirname, "..");
const deploy = JSON.parse(fs.readFileSync(path.join(repoRoot, "deployments/xlayer-196.json"), "utf8"));

const NPM = "0x315e413A11AB0df498eF83873012430ca36638Ae";

const SEL = {
  "tokenCount": "0x9f181b5e",
  "tokenAt": "0x92a91a3a",
  "allowedQuoteCount": "0x5a78a4ff",
  "launchFeeOKB": "0x9a0172cd",
  "positionOf": "0xfd2d39c5",
  "factory": "0xc45a0155",
  "wiringLocked": "0x9898f1ca",
  "taxRouterLocked": "0x5462b608",
  "taxRouter": "0xf5d6d8a4",
  "locker": "0xd7b96d4e",
  "platformTreasury": "0xe138818c",
  "mainToken": "0x3fc15f15",
  "mainTokenLocked": "0x47c11372",
  "totalFeesCollected": "0x60c6d8ae",
  "pendingBuybackOKB": "0x110aa907",
  "ownerOf": "0x6352211e"
};

let rpcId = 1;
async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC error (${method}): ${body.error.message}`);
  return body.result;
}

function padUint(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

function padAddr(addr) {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

async function ethCall(to, data) {
  return rpc("eth_call", [{ to, data }, "latest"]);
}

function decodeUint(hex) {
  return BigInt(hex);
}

function decodeBool(hex) {
  return BigInt(hex) !== 0n;
}

function decodeAddr(hex) {
  return "0x" + hex.slice(-40).toLowerCase();
}

const chainIdHex = await rpc("eth_chainId", []);
const chainId = Number(BigInt(chainIdHex));
assert.equal(chainId, 196, `Expected X Layer Mainnet 196, got ${chainId}`);

const { DirectLaunchFactory, FeeRouter, LpLocker, TaxRouter } = deploy.contracts;

for (const [name, addr] of Object.entries({ DirectLaunchFactory, FeeRouter, LpLocker, TaxRouter })) {
  const code = await rpc("eth_getCode", [addr, "latest"]);
  assert.ok(code && code.length > 2, `No bytecode at ${name} (${addr})`);
  console.log(`[OK] ${name} bytecode verified (${(code.length - 2) / 2} bytes) at ${addr}`);
}

const [wiringLocked, taxRouterLocked, feeRouterLocker, feeRouterTaxRouter, feeRouterTreasury, lockerFactory] =
  await Promise.all([
    ethCall(FeeRouter, SEL.wiringLocked).then(decodeBool),
    ethCall(FeeRouter, SEL.taxRouterLocked).then(decodeBool),
    ethCall(FeeRouter, SEL.locker).then(decodeAddr),
    ethCall(FeeRouter, SEL.taxRouter).then(decodeAddr),
    ethCall(FeeRouter, SEL.platformTreasury).then(decodeAddr),
    ethCall(LpLocker, SEL.factory).then(decodeAddr),
  ]);

assert.equal(wiringLocked, true, "FeeRouter.wiringLocked must be true");
assert.equal(taxRouterLocked, true, "FeeRouter.taxRouterLocked must be true");
assert.equal(feeRouterLocker, LpLocker.toLowerCase(), "FeeRouter.locker mismatch");
assert.equal(feeRouterTaxRouter, TaxRouter.toLowerCase(), "FeeRouter.taxRouter mismatch");
assert.equal(feeRouterTreasury, deploy.platformTreasury.toLowerCase(), "FeeRouter.platformTreasury mismatch");
assert.equal(lockerFactory, DirectLaunchFactory.toLowerCase(), "LpLocker.factory mismatch");
console.log("[OK] Contract wiring locked and verified (FeeRouter <-> LpLocker <-> DirectLaunchFactory <-> TaxRouter)");

const [tokenCount, allowedQuoteCount, launchFeeOKB, mainToken, mainTokenLocked, totalFeesCollected, pendingBuybackOKB] =
  await Promise.all([
    ethCall(DirectLaunchFactory, SEL.tokenCount).then(decodeUint),
    ethCall(DirectLaunchFactory, SEL.allowedQuoteCount).then(decodeUint),
    ethCall(DirectLaunchFactory, SEL.launchFeeOKB).then(decodeUint),
    ethCall(FeeRouter, SEL.mainToken).then(decodeAddr),
    ethCall(FeeRouter, SEL.mainTokenLocked).then(decodeBool),
    ethCall(FeeRouter, SEL.totalFeesCollected).then(decodeUint),
    ethCall(FeeRouter, SEL.pendingBuybackOKB).then(decodeUint),
  ]);

assert.ok(tokenCount >= 6n, `Expected tokenCount >= 6, got ${tokenCount}`);
assert.equal(allowedQuoteCount, 15n, `Expected 15 allowed quotes, got ${allowedQuoteCount}`);
assert.equal(launchFeeOKB, 10n ** 16n, `Expected 0.01 OKB launch fee, got ${launchFeeOKB}`);
console.log(
  `[OK] Factory state: tokenCount=${tokenCount}, allowedQuoteCount=${allowedQuoteCount}, launchFeeOKB=${Number(launchFeeOKB) / 1e18} OKB`,
);
console.log(
  `[OK] FeeRouter state: totalFeesCollected=${totalFeesCollected} wei, pendingBuybackOKB=${pendingBuybackOKB} wei, mainToken=${mainToken} (locked=${mainTokenLocked})`,
);

for (let i = 0n; i < tokenCount; i++) {
  const tokenAddr = decodeAddr(await ethCall(DirectLaunchFactory, SEL.tokenAt + padUint(i)));
  const positionId = decodeUint(await ethCall(LpLocker, SEL.positionOf + padAddr(tokenAddr)));
  assert.ok(positionId > 0n, `Token #${i} (${tokenAddr}) has no locked positionId`);
  const nftOwner = decodeAddr(await ethCall(NPM, SEL.ownerOf + padUint(positionId)));
  assert.equal(nftOwner, LpLocker.toLowerCase(), `LP NFT ${positionId} for ${tokenAddr} not owned by LpLocker`);
  console.log(`[OK] Token #${i} ${tokenAddr} -> LP NFT #${positionId} locked in LpLocker`);
}

console.log("\nLive X Layer Mainnet (196) verification PASSED.");
