#!/usr/bin/env node
/**
 * Deploys BurnMap and BurnMapCommand, or with --contracts coin-burner CoinBurnerFactory, on X Layer (chain 196), from
 * an explicit commit in a temporary folder:
 * sources and libraries come from git, never from the working folder (source.mjs).
 *
 * - SIMULATION IS THE DEFAULT and sends nothing. Transactions need --broadcast, and --allow-live too unless the RPC is
 *   local.
 * - Refuses to run if the output file exists, or if an earlier broadcast stopped halfway. None of these contracts has an owner,
 *   so a half-finished deployment can be left alone: look at it, then pass --start-over to deploy again.
 * - The key comes from the environment variable XLAYER_DEPLOYER_PRIVATE_KEY and is never printed or put in arguments. A
 *   simulation needs no key.
 * - Before a Burn Map broadcast it asks the ML-DSA-65 precompile (check-verifier.mjs) and stops unless every answer is right.
 *   --skip-verifier-check works on a local RPC only.
 * - It never spends more than --max-spend-okb on network fees (default 0.001, at most 0.01). The highest possible cost
 *   is worked out from a simulation right before sending, and the fee per gas is fixed to that.
 * - After a broadcast it runs the read-only Verify script and writes the output file only if that passes. If the
 *   node was behind or the connection dropped at that point, --finish repeats only this part and sends nothing.
 *
 * Usage:
 *   node scripts/burn-map/deploy-burn-map.mjs --commit <sha> [--contracts coin-burner] [--rpc <url>] [--out <file>]
 *     [--broadcast [--allow-live]] [--max-spend-okb 0.001]
 *     [--start-over | --finish] [--skip-verifier-check]
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { BUILD_ENV, exportSource, git, REPO, tool } from "./source.mjs";

const CHAIN = 196;
/** What can be deployed: the forge scripts, the contracts in order, and the name under which the check reads each one. */
const SETS = {
  "burn-map": { deploy: "DeployBurnMap", verify: "VerifyBurnMap", contracts: { BurnMap: "BURN_MAP", BurnMapCommand: "BURN_MAP_COMMAND" }, verifier: true },
  "coin-burner": { deploy: "DeployCoinBurner", verify: "VerifyCoinBurner", contracts: { CoinBurnerFactory: "COIN_BURNER_FACTORY" }, verifier: false },
};
const HARD_CAP = 10n ** 16n; // 0.01 OKB

function parseArgs(argv) {
  const o = { commit: null, rpc: "https://rpc.xlayer.tech", out: null, cap: "0.001", contracts: "burn-map" };
  const flags = { "--broadcast": "broadcast", "--allow-live": "allowLive", "--start-over": "startOver", "--finish": "finish", "--skip-verifier-check": "skipVerifier" };
  const values = { "--commit": "commit", "--rpc": "rpc", "--out": "out", "--max-spend-okb": "cap", "--contracts": "contracts" };
  for (let i = 0; i < argv.length; i++) {
    if (flags[argv[i]]) o[flags[argv[i]]] = true;
    else if (values[argv[i]] && argv[i + 1]) o[values[argv[i]]] = argv[++i];
    else throw new Error(`Unknown or incomplete argument: ${argv[i]}`);
  }
  if (!Object.hasOwn(SETS, o.contracts)) throw new Error(`--contracts must be one of: ${Object.keys(SETS).join(", ")}`);
  o.set = SETS[o.contracts];
  o.out ??= path.resolve(`${o.contracts}-deploy.json`);
  if (!o.commit) throw new Error("--commit <sha> is required");
  if (o.allowLive && !o.broadcast) throw new Error("--allow-live only applies together with --broadcast");
  if (o.finish && (o.broadcast || o.startOver)) throw new Error("--finish sends nothing and goes without --broadcast and --start-over");
  if (!/^\d+(\.\d{1,18})?$/.test(o.cap)) throw new Error("--max-spend-okb must be a plain number");
  const [whole, part = ""] = o.cap.split(".");
  o.cap = BigInt(whole + part.padEnd(18, "0"));
  if (o.cap > HARD_CAP) throw new Error("--max-spend-okb can't be more than 0.01");
  return o;
}

const okb = (wei) => (Number(wei) / 1e18).toFixed(9);
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim();
const show = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: "inherit", ...options });

async function rpcCall(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/** Reads the simulation that just ran: who deploys, and what the deployment costs at today's price and at most. */
async function readCost(o, cwd) {
  const plan = JSON.parse(fs.readFileSync(path.join(cwd, `broadcast/${o.set.deploy}.s.sol`, String(CHAIN), "dry-run/run-latest.json"), "utf8")).transactions;
  const wanted = Object.keys(o.set.contracts);
  if (plan.length !== wanted.length || plan.some((t, i) => t.transactionType !== "CREATE" || t.contractName !== wanted[i])) throw new Error(`The simulation did not end in exactly these deployments: ${wanted.join(", ")}; nothing was sent`);
  const gas = plan.reduce((sum, t) => sum + BigInt(t.transaction.gas), 0n);
  const now = BigInt(await rpcCall(o.rpc, "eth_gasPrice"));
  const fee = now * 2n;
  const most = gas * fee;
  const from = plan[0].transaction.from;
  console.log(`[deploy] Network fees: expected about ${okb((gas * now * 10n) / 13n)} OKB, at most ${okb(most)} OKB, limit ${okb(o.cap)} OKB`);
  return { from, fee, most };
}

/** Simulates once more and returns the most to pay per gas, or stops if the deployment could cost more than the cap. */
async function feeWithinCap(o, script, cwd, env, key) {
  run(tool("forge"), script, { cwd, env: { ...env, PRIVATE_KEY: key } });
  const { from, fee, most } = await readCost(o, cwd);
  const held = BigInt(await rpcCall(o.rpc, "eth_getBalance", [from, "latest"]));
  console.log(`[deploy] Deployer ${from} holds ${okb(held)} OKB`);
  if (most > o.cap) throw new Error("The deployment could cost more than --max-spend-okb; nothing was sent");
  if (held < most) throw new Error(`The deployer holds ${okb(held)} OKB, less than the most it could need; nothing was sent`);
  return fee;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = path.resolve(o.out);
  const state = `${out}.broadcast`;
  const lock = `${out}.lock`;
  if (fs.existsSync(out)) throw new Error(`Refusing to run twice: deployment file already exists at ${out}`);
  if (o.broadcast && fs.existsSync(state) && !o.startOver) {
    throw new Error(`An earlier broadcast did not finish; its transactions are recorded in ${state}. Pass --finish to check the contracts and write the output file without sending anything. Only if a contract is missing there, pass --start-over to deploy again.`);
  }
  if (o.finish && !fs.existsSync(state)) throw new Error(`Nothing to finish: there is no ${state}`);

  const chain = Number(await rpcCall(o.rpc, "eth_chainId"));
  if (chain !== CHAIN) throw new Error(`Expected chain ${CHAIN}, got ${chain}`);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(o.rpc).hostname);
  if (o.broadcast && !local && !o.allowLive) throw new Error("Refusing to broadcast to a non-local RPC without --allow-live");

  if (o.skipVerifier && !local) throw new Error("--skip-verifier-check works on a local RPC only");

  let key = null;
  if (o.broadcast) {
    key = (process.env.XLAYER_DEPLOYER_PRIVATE_KEY ?? "").trim().replace(/^(0x)?/, "0x");
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("XLAYER_DEPLOYER_PRIVATE_KEY must be set to a 32-byte hex key for --broadcast");
  }
  if (o.set.verifier && !o.skipVerifier && !o.finish) {
    const r = spawnSync("node", [path.join(REPO, "scripts/burn-map/check-verifier.mjs"), "--rpc", o.rpc], { stdio: "inherit" });
    if (r.status !== 0 && o.broadcast) throw new Error("The ML-DSA-65 precompile did not answer as expected; nothing was deployed");
  }

  const commit = git(REPO, "rev-parse", "--verify", `${o.commit}^{commit}`);
  if (o.finish && fs.readFileSync(path.join(state, "commit"), "utf8") !== commit) throw new Error("The earlier broadcast used another commit; pass that one");
  console.log(`[deploy] ${o.broadcast ? "BROADCAST" : o.finish ? "CHECK of an earlier broadcast (no transactions)" : "SIMULATION (no transactions)"} of commit ${commit}`);
  if (o.broadcast || o.finish) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
    } catch {
      let alive = false;
      try { process.kill(Number(fs.readFileSync(lock, "utf8")), 0); alive = true; } catch {}
      if (alive) throw new Error(`Refusing to run twice: the run holding ${lock} is still running`);
      fs.writeFileSync(lock, String(process.pid));
    }
  }

  const tree = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "burn-map-deploy-"));
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => {}); // forge finishes, then this cleans up
  try {
    const libraries = exportSource(commit, tree);
    console.log(`[deploy] Libraries: ${Object.entries(libraries).map(([name, sha]) => `${name} ${sha}`).join(", ")}`);
    const cwd = path.join(tree, "contracts");
    const env = { ...process.env, ...BUILD_ENV };
    delete env.PRIVATE_KEY;
    delete env.XLAYER_DEPLOYER_PRIVATE_KEY;
    const script = ["script", `script/${o.set.deploy}.s.sol:${o.set.deploy}`, "--rpc-url", o.rpc];
    if (!o.broadcast && !o.finish) {
      show(tool("forge"), [...script, "--priority-gas-price", "1"], { cwd, env });
      await readCost(o, cwd);
      console.log("[deploy] Simulation finished. Nothing was sent and no file was written.");
      return;
    }

    const saved = path.join(state, `${o.set.deploy}.s.sol`, String(CHAIN), "run-latest.json");
    if (o.broadcast) {
      if (fs.existsSync(state)) fs.renameSync(state, `${state}.${Date.now()}`);
      fs.mkdirSync(state, { mode: 0o700 });
      fs.writeFileSync(path.join(state, "commit"), commit);
      fs.symlinkSync(state, path.join(cwd, "broadcast")); // forge records each transaction there while it runs
      let fee;
      try {
        fee = await feeWithinCap(o, script, cwd, env, key);
      } catch (error) {
        fs.rmSync(state, { recursive: true, force: true }); // nothing was sent
        throw error;
      }
      try {
        show(tool("forge"), [...script, "--broadcast", "--slow", "--with-gas-price", String(fee), "--priority-gas-price", String(fee / 20n + 1n)], { cwd, env: { ...env, PRIVATE_KEY: key } });
      } catch (error) {
        if (!fs.existsSync(saved)) fs.rmSync(state, { recursive: true, force: true }); // forge records before it sends
        throw new Error("forge did not finish the deployment" + (fs.existsSync(saved) ? `; see ${saved}` : "; nothing was sent"), { cause: error });
      }
    }

    const record = JSON.parse(fs.readFileSync(saved, "utf8"));
    const find = (name) => {
      const tx = record.transactions.find((t) => t.transactionType === "CREATE" && t.contractName === name);
      const receipt = record.receipts.find((r) => r.transactionHash === tx?.hash);
      if (!receipt || Number(receipt.status) !== 1) throw new Error(`${name} was not deployed; see ${saved}`);
      return {
        address: run(tool("cast"), ["to-check-sum-address", tx.contractAddress]),
        txHash: tx.hash, blockNumber: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed),
      };
    };
    const names = Object.keys(o.set.contracts);
    const made = Object.fromEntries(names.map((name) => [name, find(name)]));
    console.log(`[deploy] On chain: ${names.map((name) => `${name} ${made[name].address}`).join(", ")}`);
    // Public nodes can be a few blocks behind the one that confirmed the transactions.
    for (let left = 3; ; left--) {
      try {
        show(tool("forge"), ["script", `script/${o.set.verify}.s.sol:${o.set.verify}`, "--rpc-url", o.rpc], {
          cwd, env: { ...env, ...Object.fromEntries(names.map((name) => [o.set.contracts[name], made[name].address])) },
        });
        break;
      } catch {
        if (left === 1) throw new Error("Everything is on chain, but the check did not pass. Do not deploy again. Wait a minute, then run the same command with --finish instead of --broadcast --allow-live");
        await new Promise((done) => setTimeout(done, 6_000));
      }
    }
    const result = {
      chainId: CHAIN, commit, deployedAt: new Date().toISOString(), deployBlock: made[names[0]].blockNumber,
      contracts: Object.fromEntries(names.map((name) => [name, made[name].address])),
      deployments: made,
    };
    fs.writeFileSync(`${out}.tmp`, JSON.stringify(result, null, 2) + "\n");
    fs.renameSync(`${out}.tmp`, out);
    fs.rmSync(state, { recursive: true, force: true });
    console.log(`[deploy] Deployed and checked. Wrote ${out}`);
  } finally {
    fs.rmSync(tree, { recursive: true, force: true });
    if (o.broadcast || o.finish) fs.rmSync(lock, { force: true });
  }
}

main().catch((error) => {
  console.error(`[deploy] ${error.message}`);
  process.exit(1);
});
