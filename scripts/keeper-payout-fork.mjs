#!/usr/bin/env node
/**
 * After-launch keeper payout rehearsal on an anvil fork of X Layer.
 * Writes only to localhost. Never reads a real keeper key.
 *
 *   node scripts/keeper-payout-fork.mjs [--hours 4] [--port 18557]
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const HOURS = Number(opt("--hours", "4"));
const PORT = Number(opt("--port", "18557"));
const RPC = `http://127.0.0.1:${PORT}`;
const FORK = "https://rpc.xlayer.tech";
const FACTORY = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe";
const DIV_FACTORY = "0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7";
const TAX = "0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D";
// Public anvil test keys. They hold nothing on a real network.
const LAUNCHER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TRADER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const KEEPER_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const foundryBin = path.join(process.env.HOME || "", ".foundry/bin");
if (fs.existsSync(foundryBin)) process.env.PATH = `${foundryBin}${path.delimiter}${process.env.PATH || ""}`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), "okpad-keeper-fork-"));
const logFile = path.join(work, "anvil.log");
const statePath = path.join(work, "state.json");

function cast(args) {
  const r = spawnSync("cast", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || "cast failed").trim());
  return (r.stdout || "").trim();
}

async function rpc(method, params = []) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

function addrOf(key) {
  return cast(["wallet", "address", "--private-key", key]);
}

function send(key, to, sig, args, value) {
  const cmd = ["send", to, sig, ...args, "--private-key", key, "--rpc-url", RPC, "--gas-limit", "15000000", "--json"];
  if (value) cmd.push("--value", value);
  const out = JSON.parse(cast(cmd));
  if (out.status !== "0x1") throw new Error(`tx failed: ${sig}`);
  return out;
}

async function claimLogs(pool, fromBlock, toBlock) {
  const topic = cast(["keccak", "RewardsClaimed(address,address,uint256,address)"]);
  const out = [];
  let start = BigInt(fromBlock);
  const end = BigInt(toBlock);
  while (start <= end) {
    const stop = start + 99n > end ? end : start + 99n;
    const chunk = await rpc("eth_getLogs", [
      {
        address: pool,
        fromBlock: "0x" + start.toString(16),
        toBlock: "0x" + stop.toString(16),
        topics: [topic],
      },
    ]);
    out.push(...chunk);
    start = stop + 1n;
  }
  return out;
}

function startAnvil() {
  const fd = fs.openSync(logFile, "w");
  return spawn(
    "anvil",
    ["--fork-url", FORK, "--chain-id", "196", "--port", String(PORT), "--hardfork", "cancun", "--gas-limit", "60000000", "--silent"],
    { stdio: ["ignore", fd, fd] },
  );
}

async function waitRpc() {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await rpc("eth_chainId")) === "0xc4") return;
    } catch {
      // starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("anvil did not start\n" + fs.readFileSync(logFile, "utf8"));
}

function runKeeper() {
  const env = {
    ...process.env,
    KEEPER_RPC_URLS: RPC,
    KEEPER_STATE_PATH: statePath,
    KEEPER_CONFIRMATIONS: "1",
    KEEPER_START_BLOCK: startBlock,
    KEEPER_RUN_TIME_BUDGET_MS: "60000",
    KEEPER_SWEEP_TREASURY: "false",
    KEEPER_RUN_BUYBACKS: "false",
    KEEPER_COLLECT_STANDARD_TOKENS: "false",
    KEEPER_GROW_POOL_ORACLES: "false",
    KEEPER_CLEAR_PARKED_FEES: "false",
    OKPAD_KEEPER_PRIVATE_KEY: KEEPER_KEY,
    KEEPER_EXECUTE: "true",
  };
  const r = spawnSync("node", ["dist/cli.js", "run", "--once", "--execute"], {
    cwd: path.join(REPO, "keeper"),
    env,
    encoding: "utf8",
  });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

let startBlock = "0";
const anvil = startAnvil();
const stop = () => {
  if (anvil.exitCode === null) anvil.kill("SIGKILL");
};
process.on("exit", stop);

try {
  await waitRpc();
  const launcher = addrOf(LAUNCHER_KEY);
  const trader = addrOf(TRADER_KEY);
  const keeper = addrOf(KEEPER_KEY);
  for (const a of [launcher, trader, keeper]) {
    await rpc("anvil_setBalance", [a, "0x" + (50n * 10n ** 18n).toString(16)]);
  }
  const launchFrom = BigInt(await rpc("eth_blockNumber"));
  startBlock = String(Number(launchFrom));
  console.log(`fork ready at block ${startBlock}; keeper ${keeper}`);

  const salt = cast(["keccak", `keeper-payout-${Date.now()}`]);
  const launch = send(
    LAUNCHER_KEY,
    FACTORY,
    "launch(string,string,string,address,uint8,bytes32,uint256)",
    ["KeeperDiv", "KDIV", "ipfs://keeper-fork", DIV_FACTORY, "0", salt, "0"],
    "0.06ether",
  );
  const launched = launch.logs.find((l) => l.address.toLowerCase() === FACTORY.toLowerCase());
  const token = "0x" + launched.topics[1].slice(-40);
  const pool = cast(["call", FACTORY, "feeRecipientOf(address)(address)", token, "--rpc-url", RPC]);
  console.log(`dividend token ${token} pool ${pool}`);

  // Enough volume for the ~0.016 OKB round-close floor (1% pool fee, 70% holder share).
  send(TRADER_KEY, TAX, "buyWithOkb(address,uint256)", [token, "0"], "2ether");
  send(LAUNCHER_KEY, TAX, "buyWithOkb(address,uint256)", [token, "0"], "2ether");

  const ticks = HOURS * 12; // every 5 minutes
  const claims = [];
  let gasSpent = 0n;
  let rewardsPaid = 0n;
  let payoutTxs = 0;
  let emptySkips = 0;
  const paidByHolder = new Map();

  for (let i = 0; i < ticks; i++) {
    if (i > 0 && i % 3 === 0) {
      try {
        send(TRADER_KEY, TAX, "buyWithOkb(address,uint256)", [token, "0"], "2ether");
      } catch (e) {
        console.log(`trade skipped at tick ${i}: ${e.message}`);
      }
    }
    await rpc("evm_increaseTime", [300]);
    await rpc("evm_mine", []);
    const before = BigInt(await rpc("eth_getBalance", [keeper, "latest"]));
    const run = runKeeper();
    const after = BigInt(await rpc("eth_getBalance", [keeper, "latest"]));
    if (after < before) gasSpent += before - after;
    if (run.status !== 0) {
      console.log(run.out.slice(-1500));
      throw new Error(`keeper tick ${i} exited ${run.status}`);
    }
    if (i === 0) console.log(run.out.slice(-2000));
    if (/nothing owed|skipping holder payouts|payable=0/.test(run.out)) emptySkips++;
    const head = await rpc("eth_blockNumber");
    const logs = await claimLogs(pool, launchFrom, head);
    const fresh = logs.slice(claims.length);
    for (const log of fresh) {
      const user = "0x" + log.topics[1].slice(-40);
      const amount = BigInt(log.data.slice(0, 66));
      rewardsPaid += amount;
      payoutTxs++;
      const key = `${user}:${log.transactionHash}:${log.logIndex}`;
      if (paidByHolder.has(key)) throw new Error("duplicate claim log " + key);
      paidByHolder.set(key, amount);
      claims.push({ user, amount: amount.toString(), tx: log.transactionHash, tick: i });
    }
    // Immediate retry in the same round must not pay the same claim again.
    const retry = runKeeper();
    const afterRetry = BigInt(await rpc("eth_getBalance", [keeper, "latest"]));
    if (afterRetry < after) gasSpent += after - afterRetry;
    if (retry.status !== 0) throw new Error(`keeper retry at tick ${i} exited ${retry.status}`);
    const logsAfterRetry = await claimLogs(pool, launchFrom, await rpc("eth_blockNumber"));
    if (logsAfterRetry.length !== claims.length) {
      throw new Error(`retry at tick ${i} created extra claims: ${claims.length} -> ${logsAfterRetry.length}`);
    }
    console.log(
      `tick ${i + 1}/${ticks}: claims=${claims.length} rewards=${rewardsPaid} gasSpent=${gasSpent} emptySkips=${emptySkips}`,
    );
  }

  const summary = {
    ok: true,
    hours: HOURS,
    ticks,
    token,
    pool,
    payoutEvents: claims.length,
    payoutTxs,
    rewardsPaidWei: rewardsPaid.toString(),
    keeperGasSpentWei: gasSpent.toString(),
    emptySkips,
    doublePayments: 0,
    gasVsRewards: rewardsPaid === 0n ? null : Number(gasSpent) / Number(rewardsPaid),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (claims.length === 0) {
    console.error("no payouts observed");
    process.exit(1);
  }
  if (rewardsPaid > 0n && gasSpent > rewardsPaid) {
    console.error("gas spent exceeded rewards paid");
    process.exit(1);
  }
  console.log("keeper payout fork rehearsal passed");
} catch (e) {
  console.error(e.stack || e.message || e);
  process.exit(1);
} finally {
  stop();
}
