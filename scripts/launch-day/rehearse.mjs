#!/usr/bin/env node
/**
 * Fork rehearsal of launch-day steps 1, 2 and 5.
 *
 * Starts anvil as a fork of X Layer and never talks to mainnet with a write.
 * The live owner key is not available here, so the fork hands ownership to a
 * throwaway Foundry keystore account (`okpad-owner`) and that account signs
 * the launch and the lock. The keystore and its password file stay in a temp
 * directory outside the repo and are deleted when the run ends.
 * Never reads XLAYER_OWNER_PRIVATE_KEY. Never prints a private key.
 *
 *   node scripts/launch-day/rehearse.mjs
 *   node scripts/launch-day/rehearse.mjs --fork-url https://rpc.xlayer.tech --port 18547
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CHAIN_ID,
  CONTRACTS,
  DEFAULT_RPC,
  ERR,
  OWNER,
  REPO_ROOT,
  SEL,
  TOPIC,
  WOKB,
  ZERO,
  decodeAddr,
  decodeUint,
  encodeAddressCall,
  ethCall,
  ethCallResult,
  hasFlag,
  isLocalRpc,
  option,
  padAddr,
  padUint,
  readLaunchPoolGuard,
  readLaunchState,
  revertSelector,
  rpc,
  sameAddr,
  startAnvilFork,
  waitForRpc,
} from "./lib.mjs";

const foundryBin = path.join(process.env.HOME || "", ".foundry/bin");
if (fs.existsSync(foundryBin) && !(process.env.PATH || "").split(path.delimiter).includes(foundryBin)) {
  process.env.PATH = `${foundryBin}${path.delimiter}${process.env.PATH || ""}`;
}

const argv = process.argv.slice(2);
if (hasFlag(argv, "--help") || hasFlag(argv, "-h")) {
  console.log(`Fork rehearsal for the official token launch. Writes only to local anvil.

  node scripts/launch-day/rehearse.mjs [--fork-url URL] [--port N] [--out FILE]

Default fork URL: ${DEFAULT_RPC}
`);
  process.exit(0);
}

const FORK_URL = option(argv, "--fork-url", DEFAULT_RPC);
const PORT = Number(option(argv, "--port", "18547"));
const LOCAL = `http://127.0.0.1:${PORT}`;
const OUT = option(argv, "--out", "");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "okpad-launch-day-"));
const LOG = path.join(WORK, "anvil.log");

if (!isLocalRpc(LOCAL)) {
  console.error("Refusing to run: local RPC is not loopback.");
  fs.rmSync(WORK, { recursive: true, force: true });
  process.exit(2);
}

const results = [];
function record(step, ok, evidence) {
  results.push({ step, ok: Boolean(ok), evidence });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}: ${evidence}`);
}

function fail(step, evidence) {
  record(step, false, evidence);
  throw new Error(`${step}: ${evidence}`);
}

function cast(args, extraEnv = {}) {
  const r = spawnSync("cast", args, { encoding: "utf8", env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) {
    const err = new Error((r.stderr || r.stdout || "cast failed").trim());
    err.stdout = r.stdout;
    err.stderr = r.stderr;
    throw err;
  }
  return (r.stdout || "").trim();
}

const KEYSTORE_HOME = path.join(WORK, "foundry-home");
const PASSWORD_FILE = path.join(WORK, "keystore-password");

function randomKey() {
  return "0x" + crypto.randomBytes(32).toString("hex");
}

function importAccount(name) {
  const key = randomKey();
  const password = fs.readFileSync(PASSWORD_FILE, "utf8").trim();
  cast(
    ["wallet", "import", name, "--private-key", key, "--keystore-dir", path.join(KEYSTORE_HOME, ".foundry", "keystores")],
    { HOME: KEYSTORE_HOME, CAST_UNSAFE_PASSWORD: password },
  );
  const address = cast(["wallet", "address", "--account", name, "--password-file", PASSWORD_FILE], { HOME: KEYSTORE_HOME });
  return address;
}

function sendWithAccount(account, to, sig, args, valueWei = 0n) {
  if (!isLocalRpc(LOCAL)) throw new Error("write blocked: RPC is not local");
  const castArgs = [
    "send",
    to,
    sig,
    ...args,
    "--rpc-url",
    LOCAL,
    "--account",
    account,
    "--password-file",
    PASSWORD_FILE,
    "--json",
  ];
  if (valueWei > 0n) castArgs.push("--value", valueWei.toString());
  const out = cast(castArgs, { HOME: KEYSTORE_HOME });
  const parsed = JSON.parse(out);
  const hash = parsed.transactionHash || parsed.transaction_hash;
  if (!hash) throw new Error(`cast send returned no hash for ${sig}`);
  if (parsed.status && parsed.status !== "0x1" && parsed.status !== 1 && parsed.status !== "1") {
    throw new Error(`tx ${hash} failed`);
  }
  return parsed;
}

function encodeLaunch(name, symbol, metadata, recipient, preset, salt, minOut) {
  return cast([
    "calldata",
    "launch(string,string,string,address,uint8,bytes32,uint256)",
    name,
    symbol,
    metadata,
    recipient,
    String(preset),
    salt,
    String(minOut),
  ]);
}

function encodePredict(creator, name, symbol, salt) {
  return cast(["calldata", "predictToken(address,string,string,bytes32)", creator, name, symbol, salt]);
}

async function assertPredictedPoolClear(from, name, symbol, salt) {
  const predicted = decodeAddr(
    await ethCall(LOCAL, CONTRACTS.DirectLaunchFactory, encodePredict(from, name, symbol, salt)),
  );
  const guard = await readLaunchPoolGuard(LOCAL, predicted);
  if (guard.blocked) {
    throw new Error(
      `predicted token ${predicted} pool ${guard.pool} is blocked (${guard.reason}); pick a new salt`,
    );
  }
  return predicted;
}

async function sendLocal(from, to, data, valueWei = 0n) {
  if (!isLocalRpc(LOCAL)) throw new Error("write blocked: RPC is not local");
  const tx = {
    from,
    to,
    data,
    value: "0x" + BigInt(valueWei).toString(16),
  };
  let gas = 12_000_000n;
  try {
    const estimated = BigInt(await rpc(LOCAL, "eth_estimateGas", [tx]));
    gas = estimated + estimated / 2n + 100_000n;
  } catch (e) {
    throw new Error(`estimateGas failed for ${to}: ${e.message}`);
  }
  const hash = await rpc(LOCAL, "eth_sendTransaction", [{ ...tx, gas: "0x" + gas.toString(16) }]);
  for (let i = 0; i < 80; i++) {
    const receipt = await rpc(LOCAL, "eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        const call = await ethCallResult(LOCAL, to, data, from);
        throw new Error(`tx ${hash} failed (gasUsed=${receipt.gasUsed}); eth_call: ${call.ok ? "would succeed" : call.error?.message}`);
      }
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no receipt for ${hash}`);
}

async function sendLocalExpectRevert(from, to, data) {
  const call = await ethCallResult(LOCAL, to, data, from);
  if (call.ok) return { reverted: false, selector: "", data: call.result };
  return { reverted: true, selector: revertSelector(call.data), data: call.data, message: call.error?.message };
}

function tokenFromReceipt(receipt) {
  const log = (receipt.logs || []).find(
    (l) => sameAddr(l.address, CONTRACTS.DirectLaunchFactory) && (l.topics?.[0] || "").toLowerCase() === TOPIC.tokenLaunched,
  );
  if (!log) throw new Error("TokenLaunched log missing");
  return decodeAddr(log.topics[1]);
}

async function launchToken({ from, name, symbol, salt, buyWei, minTokensOut = 0, account }) {
  if (buyWei > 0n && BigInt(minTokensOut) === 0n) {
    throw new Error("a launch buy must set a nonzero minTokensOut");
  }
  if (buyWei === 0n && BigInt(minTokensOut) !== 0n) {
    throw new Error("a fee-only launch must set minTokensOut to 0");
  }
  await assertPredictedPoolClear(from, name, symbol, salt);
  const fee = decodeUint(await ethCall(LOCAL, CONTRACTS.DirectLaunchFactory, SEL.launchFeeOKB));
  const value = fee + buyWei;
  if (account) {
    const receipt = sendWithAccount(
      account,
      CONTRACTS.DirectLaunchFactory,
      "launch(string,string,string,address,uint8,bytes32,uint256)",
      [name, symbol, "ipfs://okpad-launch-day-rehearsal", from, "0", salt, String(minTokensOut)],
      value,
    );
    return { token: tokenFromReceipt(receipt), receipt, fee };
  }
  const data = encodeLaunch(name, symbol, "ipfs://okpad-launch-day-rehearsal", from, 0, salt, minTokensOut);
  const receipt = await sendLocal(from, CONTRACTS.DirectLaunchFactory, data, value);
  return { token: tokenFromReceipt(receipt), receipt, fee };
}

let anvil;
const stop = () => {
  if (anvil && anvil.exitCode === null) anvil.kill("SIGKILL");
};
const cleanup = () => {
  stop();
  fs.rmSync(WORK, { recursive: true, force: true });
};
process.on("exit", cleanup);
for (const s of ["SIGINT", "SIGTERM"]) {
  process.on(s, () => {
    cleanup();
    process.exit(130);
  });
}

try {
  console.log(`Starting anvil fork of ${FORK_URL} on ${LOCAL}`);
  anvil = startAnvilFork({ forkUrl: FORK_URL, port: PORT, logFile: LOG });
  await waitForRpc(LOCAL);
  const chainId = Number(BigInt(await rpc(LOCAL, "eth_chainId")));
  if (chainId !== CHAIN_ID) fail("fork chain id", `got ${chainId}`);
  record("fork chain id", true, String(chainId));

  console.log("\nPreflight: live chain is still unset (read-only)");
  const live = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts/launch-day/verify-main-token.mjs"), "--rpc", FORK_URL, "--expect-unset"],
    { encoding: "utf8" },
  );
  process.stdout.write(live.stdout || "");
  if (live.stderr) process.stderr.write(live.stderr);
  record("live preflight --expect-unset", live.status === 0, `exit ${live.status}`);
  if (live.status !== 0) fail("live preflight", "live FeeRouter is not unset; stop");

  const before = await readLaunchState(LOCAL);
  record("FeeRouter owner", sameAddr(before.owner, OWNER), before.owner);
  record("factory owner", sameAddr(before.factoryOwner, OWNER), before.factoryOwner);
  if (!sameAddr(before.owner, OWNER) || !sameAddr(before.factoryOwner, OWNER)) {
    fail("owner", "fork owner does not match 0x448311052223c8B090e9f5d0D5E33881f3AE97af");
  }
  record("main token unset before launch", sameAddr(before.mainToken, ZERO) && !before.mainTokenLocked, `${before.mainToken} locked=${before.mainTokenLocked}`);
  if (!sameAddr(before.mainToken, ZERO) || before.mainTokenLocked) {
    fail("precondition", "main token is already set on this fork; rehearsal needs an unset lock");
  }

  fs.mkdirSync(path.join(KEYSTORE_HOME, ".foundry", "keystores"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(PASSWORD_FILE, crypto.randomBytes(24).toString("hex") + "\n", { mode: 0o600 });
  const keystoreOwner = importAccount("okpad-owner");
  const keystoreDeployer = importAccount("okpad-deployer");
  record("keystore okpad-owner imported", Boolean(keystoreOwner) && !sameAddr(keystoreOwner, OWNER), keystoreOwner);
  record("keystore okpad-deployer imported", Boolean(keystoreDeployer) && !sameAddr(keystoreDeployer, keystoreOwner), keystoreDeployer);

  await rpc(LOCAL, "anvil_setBalance", [keystoreOwner, "0x" + (50n * 10n ** 18n).toString(16)]);
  await rpc(LOCAL, "anvil_setBalance", [keystoreDeployer, "0x" + (1n * 10n ** 18n).toString(16)]);

  // Fork-only fallback: the live owner key is not loaded. Impersonate the live
  // owner just long enough to hand factory and FeeRouter ownership to the
  // keystore account, then sign every owner write with --account okpad-owner.
  await rpc(LOCAL, "anvil_impersonateAccount", [OWNER]);
  await rpc(LOCAL, "anvil_setBalance", [OWNER, "0x" + (1n * 10n ** 18n).toString(16)]);
  const transferData = encodeAddressCall(SEL.transferOwnership || "0xf2fde38b", keystoreOwner);
  await sendLocal(OWNER, CONTRACTS.DirectLaunchFactory, transferData);
  await sendLocal(OWNER, CONTRACTS.FeeRouter, transferData);
  await rpc(LOCAL, "anvil_stopImpersonatingAccount", [OWNER]);
  sendWithAccount("okpad-owner", CONTRACTS.DirectLaunchFactory, "acceptOwnership()", []);
  sendWithAccount("okpad-owner", CONTRACTS.FeeRouter, "acceptOwnership()", []);
  const handed = await readLaunchState(LOCAL);
  record(
    "fork owner is keystore okpad-owner",
    sameAddr(handed.owner, keystoreOwner) && sameAddr(handed.factoryOwner, keystoreOwner),
    `feeRouter=${handed.owner} factory=${handed.factoryOwner}`,
  );
  if (!sameAddr(handed.owner, keystoreOwner) || !sameAddr(handed.factoryOwner, keystoreOwner)) {
    fail("ownership handoff", "keystore account did not become the fork owner");
  }

  const trader = "0x00000000000000000000000000000000000000b7";
  const stranger = "0x00000000000000000000000000000000000000a1";
  await rpc(LOCAL, "anvil_impersonateAccount", [trader]);
  await rpc(LOCAL, "anvil_impersonateAccount", [stranger]);
  await rpc(LOCAL, "anvil_setBalance", [trader, "0x" + (20n * 10n ** 18n).toString(16)]);
  await rpc(LOCAL, "anvil_setBalance", [stranger, "0x" + (1n * 10n ** 18n).toString(16)]);
  record("signing account", true, `okpad-owner ${keystoreOwner}`);

  const stamp = Date.now().toString(16).padStart(16, "0");
  const mainSalt = "0x" + stamp + "b7".repeat(24);
  const otherSalt = "0x" + stamp + "c8".repeat(24);

  console.log("\nStep 1: launch the main token through DirectLaunchFactory");
  const predictedMain = await assertPredictedPoolClear(keystoreOwner, "OKPad", "OKPAD", mainSalt);
  record("predicted pool is clear", true, predictedMain);
  const main = await launchToken({
    from: keystoreOwner,
    account: "okpad-owner",
    name: "OKPad",
    symbol: "OKPAD",
    salt: mainSalt,
    buyWei: 0n, // fee-only launch, matching the runbook; minTokensOut stays 0
  });
  record("main token launched", Boolean(main.token) && !sameAddr(main.token, ZERO), `${main.token} tx=${main.receipt.transactionHash}`);

  const other = await launchToken({
    from: trader,
    name: "Launch Day Other",
    symbol: "LDOTH",
    salt: otherSalt,
    buyWei: 0n,
  });
  record("other coin launched", Boolean(other.token) && !sameAddr(other.token, main.token), other.token);

  console.log("\nStep 2: dry-run setAndLockMainToken, then lock");
  const lockData = encodeAddressCall(SEL.setAndLockMainToken, main.token);

  const wrong = await sendLocalExpectRevert(stranger, CONTRACTS.FeeRouter, lockData);
  record(
    "wrong caller reverts",
    wrong.reverted && wrong.selector === ERR.OwnableUnauthorizedAccount,
    wrong.reverted ? `selector ${wrong.selector}` : "call succeeded",
  );

  const dry = await ethCallResult(LOCAL, CONTRACTS.FeeRouter, lockData, keystoreOwner);
  record("owner eth_call dry-run", dry.ok, dry.ok ? "setAndLockMainToken would succeed" : dry.error?.message);
  if (!dry.ok) fail("dry-run", dry.error?.message || "owner dry-run reverted");

  const stillUnset = await readLaunchState(LOCAL);
  record("dry-run did not write", sameAddr(stillUnset.mainToken, ZERO) && !stillUnset.mainTokenLocked, stillUnset.mainToken);

  const lockReceipt = sendWithAccount("okpad-owner", CONTRACTS.FeeRouter, "setAndLockMainToken(address)", [main.token]);
  const lockedLog = (lockReceipt.logs || []).some(
    (l) => sameAddr(l.address, CONTRACTS.FeeRouter) && (l.topics?.[0] || "").toLowerCase() === TOPIC.mainTokenLocked,
  );
  const afterLock = await readLaunchState(LOCAL);
  record(
    "owner locked main token",
    sameAddr(afterLock.mainToken, main.token) && afterLock.mainTokenLocked && lockedLog,
    `${afterLock.mainToken} locked=${afterLock.mainTokenLocked} tx=${lockReceipt.transactionHash}`,
  );

  const second = await sendLocalExpectRevert(keystoreOwner, CONTRACTS.FeeRouter, lockData);
  record(
    "second lock reverts",
    second.reverted && second.selector === ERR.MainTokenAlreadyLocked,
    second.reverted ? `selector ${second.selector}` : "second lock succeeded",
  );

  console.log("\nTrade on another coin and collect fees");
  const pendingBefore = afterLock.pendingBuybackOKB;
  const buyData = SEL.buyWithOkb + padAddr(other.token) + padUint(0);
  await sendLocal(trader, CONTRACTS.TaxRouter, buyData, 2n * 10n ** 17n); // 0.2 OKB
  const collectData = encodeAddressCall(SEL.collectFeesForToken, other.token);
  const collectReceipt = await sendLocal(trader, CONTRACTS.LpLocker, collectData);
  const pendingAfter = decodeUint(await ethCall(LOCAL, CONTRACTS.FeeRouter, SEL.pendingBuybackOKB));
  const routed = (collectReceipt.logs || []).some(
    (l) => sameAddr(l.address, CONTRACTS.FeeRouter) && (l.topics?.[0] || "").toLowerCase() === TOPIC.buybackAccumulated,
  );
  record(
    "other-coin trade sends buyback share toward main token",
    pendingAfter > pendingBefore && routed,
    `pendingBuybackOKB ${pendingBefore} -> ${pendingAfter} wei; BuybackAccumulated=${routed}`,
  );

  console.log("\nStep 5: read-only verify");
  const verify = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts/launch-day/verify-main-token.mjs"), "--rpc", LOCAL, "--token", main.token, "--owner", keystoreOwner],
    { encoding: "utf8" },
  );
  process.stdout.write(verify.stdout || "");
  if (verify.stderr) process.stderr.write(verify.stderr);
  record("verify-main-token on fork", verify.status === 0, `exit ${verify.status}`);

  const liveSite = spawnSync(
    process.execPath,
    [
      path.join(REPO_ROOT, "scripts/launch-day/verify-main-token.mjs"),
      "--rpc",
      FORK_URL,
      "--expect-unset",
      "--site",
      "https://okpad.family",
    ],
    { encoding: "utf8" },
  );
  process.stdout.write(liveSite.stdout || "");
  if (liveSite.stderr) process.stderr.write(liveSite.stderr);
  record(
    "live site still unset (read-only)",
    liveSite.status === 0,
    `exit ${liveSite.status}; production site is checked again after the owner sets NEXT_PUBLIC_MAIN_TOKEN_ADDRESS and redeploys`,
  );

  const quote = decodeAddr(await ethCall(LOCAL, CONTRACTS.DirectLaunchFactory, encodeAddressCall(SEL.quoteOf, main.token)));
  record("main token quote WOKB", sameAddr(quote, WOKB), quote);

  const failed = results.filter((r) => !r.ok);
  const summary = {
    ok: failed.length === 0,
    forkUrl: FORK_URL,
    localRpc: LOCAL,
    liveOwner: OWNER,
    signingAccount: "okpad-owner",
    signingAddress: keystoreOwner,
    deployerAccount: "okpad-deployer",
    deployerAddress: keystoreDeployer,
    mainToken: main.token,
    launchTx: main.receipt.transactionHash,
    otherToken: other.token,
    lockTx: lockReceipt.transactionHash,
    pendingBuybackBefore: pendingBefore.toString(),
    pendingBuybackAfter: pendingAfter.toString(),
    results,
  };
  console.log("\n=== rehearsal summary ===");
  console.log(JSON.stringify(summary, null, 2));
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  if (failed.length) {
    console.error(`\nrehearsal failed (${failed.length})`);
    process.exitCode = 1;
  } else {
    console.log("\nrehearsal passed");
  }
} catch (e) {
  console.error(e.stack || e.message || e);
  if (fs.existsSync(LOG)) console.error(fs.readFileSync(LOG, "utf8").slice(-2000));
  process.exitCode = 1;
} finally {
  cleanup();
}
