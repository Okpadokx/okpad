#!/usr/bin/env node
/**
 * OKPad V1.6 Deployment & Sourcify Verification Script (adapted from deploy-v15.mjs)
 *
 * - Builds from an explicit commit of a repo (default: the repo this script lives in) using a
 *   detached temporary git worktree, so no local branch or working tree is modified.
 * - SIMULATION IS THE DEFAULT: forge script runs without --broadcast, so nothing is sent.
 *   Transactions are only sent when --broadcast is given explicitly.
 * - --broadcast to a non-local RPC additionally requires --allow-live (live X Layer mainnet).
 * - Uses env XLAYER_DEPLOYER_PRIVATE_KEY (never printed, never logged, never in argv). Simulation
 *   needs the key too, because DeployMainnet.s.sol reads PRIVATE_KEY to derive the owner.
 * - Refuses to run twice if the target output JSON already exists, another run is alive, or an earlier attempt
 *   may have sent transactions. An attempt that provably sent nothing never blocks the next run.
 * - Keeps Foundry's broadcast files in <out>.broadcast (owner-only permissions) while forge writes them, so even a
 *   killed run can continue with --resume. The cache part holds the RPC URL, which may contain an API key: it is
 *   gitignored and deleted once the deployment file is written.
 * - Records the LaunchpadToken creation bytecode, checked against the deployed LaunchpadTokenDeployer, for the
 *   site and SDK (custom token addresses depend on it byte for byte).
 * - Writes a separate V1.6 deployment file (default /workspace/okpad-v16-tools/okpad-v16-deploy.json)
 *   in the same schema as the V1.5 deployment JSON, so the V1.6 e2e script can read it.
 * - Verifies all 7 deployed contracts on Sourcify (including LaunchpadTokenDeployer
 *   and HolderDividendPool implementation).
 * - Records V1.6 post-deploy checks (two-step ownership, launch fee cap, observation cardinality
 *   target) in the manifest.
 *
 * Usage:
 *   node scripts/v16/deploy-v16.mjs --commit <git-sha> [--repo <repo>]
 *     [--rpc https://xlayerrpc.okx.com] [--out /workspace/okpad-v16-tools/okpad-v16-deploy.json]
 *     [--sender <address>]            (simulation only, when no key is set)
 *     [--broadcast [--allow-live]] [--resume] [--skip-sourcify]
 */

import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { codeFromArtifact, deployedCodeContains } from "../token-creation-code.mjs";

const EXPECTED_CHAIN_ID = 196;
const PLATFORM_TREASURY = "0x3679a78B588e75877017875Da74ea62ea966239A";
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const DEFAULT_OUT = "/workspace/okpad-v16-tools/okpad-v16-deploy.json";
const MIN_DEPLOYER_BALANCE_WEI = 5_000_000_000_000_000n; // 0.005 OKB safety floor

const SOURCIFY_TARGETS = [
  { key: "FeeRouter", contractPath: "src/FeeRouter.sol:FeeRouter" },
  { key: "LpLocker", contractPath: "src/LpLocker.sol:LpLocker" },
  { key: "LaunchpadTokenDeployer", contractPath: "src/LaunchpadTokenDeployer.sol:LaunchpadTokenDeployer" },
  { key: "DirectLaunchFactory", contractPath: "src/DirectLaunchFactory.sol:DirectLaunchFactory" },
  { key: "TaxRouter", contractPath: "src/TaxRouter.sol:TaxRouter" },
  { key: "HolderDividendFactory", contractPath: "src/HolderDividendFactory.sol:HolderDividendFactory" },
  { key: "HolderDividendPool", deploymentKey: "HolderDividendPoolImplementation", contractPath: "src/HolderDividendPool.sol:HolderDividendPool" },
];

function parseArgs(argv) {
  const opts = {
    commit: null,
    repo: REPO_ROOT,
    rpc: "https://xlayerrpc.okx.com",
    out: DEFAULT_OUT,
    skipSourcify: false,
    resume: false,
    broadcast: false,
    allowLive: false,
    sender: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--commit" || a === "-c") opts.commit = argv[++i];
    else if (a === "--repo") opts.repo = argv[++i];
    else if (a === "--rpc") opts.rpc = argv[++i];
    else if (a === "--out" || a === "-o") opts.out = argv[++i];
    else if (a === "--skip-sourcify") opts.skipSourcify = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--broadcast") opts.broadcast = true;
    else if (a === "--allow-live") opts.allowLive = true;
    else if (a === "--sender") opts.sender = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: node scripts/v16/deploy-v16.mjs --commit <sha> [--repo <repo>] [--rpc <url>] [--out <file>] [--sender <address>] [--broadcast [--allow-live]] [--resume] [--skip-sourcify]  (default: simulation, no transactions)"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!opts.commit) throw new Error("--commit <sha> is required");
  return opts;
}

function foundryBin(name) {
  const home = process.env.HOME || "/home/box";
  const candidate = path.join(home, ".foundry", "bin", name);
  return fs.existsSync(candidate) ? candidate : name;
}

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();
}

function runInherit(cmd, args, options = {}) {
  execFileSync(cmd, args, {
    stdio: "inherit",
    ...options,
  });
}

function toInt(val) {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    return val.startsWith("0x") ? Number.parseInt(val, 16) : Number.parseInt(val, 10);
  }
  return 0;
}

function toBigIntVal(val) {
  if (typeof val === "bigint") return val;
  if (typeof val === "number") return BigInt(val);
  if (typeof val === "string") return BigInt(val);
  return 0n;
}

function verifyOnSourcify(contractsDir, address, contractPath) {
  const forge = foundryBin("forge");
  try {
    const out = run(
      forge,
      [
        "verify-contract",
        address,
        contractPath,
        "--chain-id",
        String(EXPECTED_CHAIN_ID),
        "--verifier",
        "sourcify",
        "--watch",
      ],
      { cwd: contractsDir }
    );
    if (/exact_match|perfect|already verified/i.test(out)) return "exact_match";
    if (/partial/i.test(out)) return "partial_match";
    return "verified";
  } catch (err) {
    const msg = String(err?.stdout || "") + " " + String(err?.stderr || "") + " " + String(err?.message || "");
    if (/already verified/i.test(msg)) return "exact_match";
    return `failed: ${msg.trim().slice(0, 200)}`;
  }
}

/** True while any process still works inside dir, e.g. a forge left running after its parent was killed (Linux). */
function processUsing(dir) {
  if (!dir || !fs.existsSync("/proc")) return false;
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
      if (cwd === dir || cwd.startsWith(dir + "/")) return true;
    } catch {}
  }
  return false;
}

/** Owner-only access for everything below dir. */
function restrict(dir) {
  if (!fs.existsSync(dir)) return;
  fs.chmodSync(dir, 0o700);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) restrict(p);
    else if (e.isFile()) fs.chmodSync(p, 0o600);
  }
}

function main() {
  const opts = parseArgs(process.argv);
  const outPath = path.resolve(opts.out);
  const lockPath = `${outPath}.lock`;

  // Foundry's own record of the broadcast, kept outside the temporary worktree. --resume needs both parts:
  // broadcast/ (transactions, hashes, receipts) and cache/ (the RPC URL for each of them).
  const stateDir = `${outPath}.broadcast`;
  const stateBroadcast = path.join(stateDir, "broadcast");
  const stateCache = path.join(stateDir, "cache");
  const stateMarker = path.join(stateDir, "broadcast-started");
  const scriptDir = "DeployMainnet.s.sol";
  const runRel = path.join(scriptDir, String(EXPECTED_CHAIN_ID), "run-latest.json");

  const simulate = !opts.broadcast;
  if (opts.resume && simulate) throw new Error("--resume only applies to --broadcast runs");
  if (simulate && opts.allowLive) throw new Error("--allow-live only applies together with --broadcast");

  // 1. Refuse to run twice (atomic lock + existing output check). Simulation writes no manifest,
  // takes no lock and never touches broadcast state.
  if (fs.existsSync(outPath)) {
    throw new Error(`Refusing to run twice: deployment file already exists at ${outPath}`);
  }
  if (opts.resume && !fs.existsSync(stateDir)) {
    throw new Error(`--resume given but no previous broadcast attempt found at ${stateDir}`);
  }
  let lockFd;
  try {
    if (simulate) throw { skipLock: true };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    lockFd = fs.openSync(lockPath, "wx");
    fs.writeSync(lockFd, `pid=${process.pid} started=${new Date().toISOString()}\n`);
    fs.closeSync(lockFd);
  } catch (err) {
    if (err && err.skipLock) {
      // simulation: no lock
    } else if (err && err.code === "EEXIST") {
      let alive = false;
      try {
        const m = /pid=(\d+)/.exec(fs.readFileSync(lockPath, "utf8"));
        if (m) { try { process.kill(Number(m[1]), 0); alive = true; } catch {} }
      } catch {}
      if (alive) throw new Error(`Refusing to run twice: the run holding ${lockPath} is still running`);
      // The lock only says a run is alive. Whether a new run is safe is decided from ${stateDir} below.
      fs.writeFileSync(lockPath, `pid=${process.pid} started=${new Date().toISOString()}\n`);
    } else {
      throw err;
    }
  }

  // 2. Read private key from XLAYER_DEPLOYER_PRIVATE_KEY (never printed, never in argv).
  // Simulation may run without a key when --sender <address> is given.
  const dropLock = () => { if (!simulate && fs.existsSync(lockPath)) fs.unlinkSync(lockPath); };
  const rawKey = process.env.XLAYER_DEPLOYER_PRIVATE_KEY;
  let normalizedKey = null;
  if (rawKey && rawKey.trim()) {
    normalizedKey = rawKey.trim().startsWith("0x") ? rawKey.trim() : "0x" + rawKey.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(normalizedKey)) {
      dropLock();
      throw new Error("XLAYER_DEPLOYER_PRIVATE_KEY must be a 32-byte hex private key");
    }
  } else if (!simulate) {
    dropLock();
    throw new Error("XLAYER_DEPLOYER_PRIVATE_KEY environment variable is required for --broadcast");
  } else {
    dropLock();
    throw new Error("XLAYER_DEPLOYER_PRIVATE_KEY environment variable is required (DeployMainnet.s.sol reads PRIVATE_KEY to set the owner, even in simulation)");
  }

  const repoDir = path.resolve(opts.repo);
  const cast = foundryBin("cast");
  const forge = foundryBin("forge");

  // Resolve commit SHA without mutating source repo
  const resolvedSha = run("git", ["-C", repoDir, "rev-parse", "--verify", `${opts.commit}^{commit}`]);
  console.log(`[deploy-v16] Source repo: ${repoDir}`);
  console.log(`[deploy-v16] Target commit: ${resolvedSha}`);

  // Derive deployer address in-process via secp256k1 ECDH + cast keccak (key never in argv or disk)
  let deployer;
  if (normalizedKey) {
    const ecdh = crypto.createECDH("secp256k1");
    ecdh.setPrivateKey(Buffer.from(normalizedKey.slice(2), "hex"));
    const pubUncompressed = ecdh.getPublicKey("hex", "uncompressed").slice(2);
    const pubHash = run(cast, ["keccak", "0x" + pubUncompressed]);
    deployer = run(cast, ["to-check-sum-address", "0x" + pubHash.slice(-40)]);
    if (opts.sender && opts.sender.toLowerCase() !== deployer.toLowerCase()) {
      dropLock();
      throw new Error("--sender does not match the address of XLAYER_DEPLOYER_PRIVATE_KEY");
    }
  } else {
    deployer = run(cast, ["to-check-sum-address", opts.sender]);
  }
  console.log("[deploy-v16] Mode: " + (simulate ? "SIMULATION (no transactions)" : "BROADCAST"));
  console.log("[deploy-v16] Deployer/Owner: " + deployer);

  // Pre-flight chain ID & balance checks
  const chainId = Number.parseInt(run(cast, ["chain-id", "--rpc-url", opts.rpc]), 10);
  if (chainId !== EXPECTED_CHAIN_ID) {
    dropLock();
    throw new Error(`Expected chainId ${EXPECTED_CHAIN_ID}, got ${chainId} from ${opts.rpc}`);
  }
  const balWei = BigInt(run(cast, ["balance", deployer, "--rpc-url", opts.rpc]));
  const balOkb = run(cast, ["from-wei", balWei.toString()]);
  const nonce = run(cast, ["nonce", deployer, "--rpc-url", opts.rpc]);
  console.log(`[deploy-v16] Chain ID: ${chainId} | Balance: ${balOkb} OKB | Nonce: ${nonce}`);
  // Live-broadcast guard: a non-local RPC needs --allow-live.
  const rpcHost = (() => { try { return new URL(opts.rpc).hostname; } catch { return ""; } })();
  const rpcIsLocal = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(rpcHost);
  if (!simulate && !rpcIsLocal && !opts.allowLive) {
    dropLock();
    throw new Error("Refusing to broadcast to non-local RPC " + (rpcHost || opts.rpc) + " without --allow-live");
  }
  if (!simulate && balWei < MIN_DEPLOYER_BALANCE_WEI) {
    dropLock();
    throw new Error(`Deployer balance ${balOkb} OKB is below minimum safety floor 0.005 OKB`);
  }

  // Decide what an earlier attempt left behind. Forge writes run-latest.json before it sends the first
  // transaction, so no file plus an unchanged account nonce (mined and pending) proves nothing was sent.
  const marker = (() => {
    try { return JSON.parse(fs.readFileSync(stateMarker, "utf8")); } catch { return null; }
  })();
  const savedRun = path.join(stateBroadcast, runRel);
  const pendingNonce = () => run(cast, ["nonce", deployer, "--block", "pending", "--rpc-url", opts.rpc]);
  const nothingSent = (startNonce) => {
    if (fs.existsSync(savedRun) || startNonce == null) return false;
    try {
      return run(cast, ["nonce", deployer, "--rpc-url", opts.rpc]) === startNonce && pendingNonce() === startNonce;
    } catch {
      return false;
    }
  };
  if (!simulate && fs.existsSync(stateDir)) {
    const refuse = (msg) => { dropLock(); throw new Error(msg); };
    if (processUsing(marker?.worktree)) refuse(`forge from the previous attempt is still running in ${marker.worktree}; wait for it to finish, then use --resume`);
    if (marker?.deployer && marker.deployer !== deployer) refuse(`The previous attempt in ${stateDir} used deployer ${marker.deployer}, not ${deployer}`);
    if (fs.existsSync(savedRun)) {
      if (!opts.resume) refuse(`A previous broadcast attempt exists at ${stateDir}; refusing a fresh deployment. Continue it with --resume.`);
      if (marker?.commit && marker.commit !== resolvedSha) refuse(`--resume must use the same commit as the first attempt (${marker.commit}), got ${resolvedSha}`);
      // A hard kill can cut off a file forge was writing. Newer Foundry keeps its own recovery copy; if there is
      // none, the cache part can be rebuilt because it only lists the RPC URL once per transaction.
      const readable = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
      const savedCache = path.join(stateCache, runRel);
      if (!fs.existsSync(`${savedCache}.recovery.json`)) {
        const saved = readable(savedRun);
        if (!saved) refuse(`${savedRun} was cut off when the previous run was killed. Do not start over: compare the deployer's transactions on the explorer with that file first.`);
        if (!readable(savedCache)) {
          fs.mkdirSync(path.dirname(savedCache), { recursive: true });
          fs.writeFileSync(savedCache, JSON.stringify({ transactions: saved.transactions.map(() => ({ rpc: opts.rpc })) }), { mode: 0o600 });
          console.log("[deploy-v16] Rebuilt Foundry's RPC cache file for this broadcast.");
        }
      }
    } else if (nothingSent(marker?.nonce)) {
      console.log("[deploy-v16] The previous attempt stopped before sending anything; starting from the beginning.");
      fs.rmSync(stateDir, { recursive: true, force: true });
      opts.resume = false;
    } else {
      refuse(`${stateDir} has no broadcast file and it cannot be shown that nothing was sent (deployer nonce at start ${marker?.nonce ?? "unknown"}, now ${nonce}). Check the deployer's transactions on the explorer before removing that folder.`);
    }
  }

  // 3. Create detached temporary worktree in /tmp so release/v1.5-auto is untouched
  const wtDir = `/tmp/okpad-v16-deploy-wt-${process.pid}-${Date.now()}`;
  let broadcastSucceeded = false;
  // Without handlers a signal would end this process at once and leave forge sending on its own. With them, node
  // waits for forge, which gets Ctrl-C directly from the terminal, and then cleans up.
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => {});
  try {
    run("git", ["-C", repoDir, "worktree", "add", "--detach", wtDir, resolvedSha]);

    // Populate submodules from source repo's contracts/lib without network fetches
    const srcLib = path.join(repoDir, "contracts", "lib");
    const dstLib = path.join(wtDir, "contracts", "lib");
    for (const sub of ["forge-std", "openzeppelin-contracts"]) {
      const s = path.join(srcLib, sub);
      const d = path.join(dstLib, sub);
      if (fs.existsSync(s)) {
        fs.mkdirSync(d, { recursive: true });
        run("cp", ["-a", `${s}/.`, d]);
      }
    }

    const contractsDir = path.join(wtDir, "contracts");
    // 4. Build & run opcode guard in worktree
    console.log("[deploy-v16] Building contracts (cancun EVM)...");
    // Optional: seed the temporary worktree with artifacts another checkout already built from the
    // same commit, so forge only recompiles what differs. Avoids a full via-IR rebuild (memory heavy).
    // forge checks sources itself, so a stale or mismatched cache only causes a rebuild.
    if (process.env.V16_PREBUILT_CONTRACTS) {
      const pre = process.env.V16_PREBUILT_CONTRACTS;
      const preHead = run("git", ["-C", pre, "rev-parse", "HEAD"]).trim();
      if (preHead !== resolvedSha) throw new Error("V16_PREBUILT_CONTRACTS checkout is at " + preHead + ", not the target commit " + resolvedSha);
      for (const d of ["out", "cache"]) {
        const src = path.join(pre, "contracts", d);
        // Skip cache/<script>.s.sol: that is another checkout's saved broadcast, not a build artifact.
        const keep = (p) => !(path.dirname(p) === src && d === "cache" && p.endsWith(".s.sol"));
        if (fs.existsSync(src)) fs.cpSync(src, path.join(contractsDir, d), { recursive: true, filter: keep });
      }
      console.log("[deploy-v16] Seeded build artifacts from " + pre + " (same commit " + preHead + ")");
    }
    runInherit(forge, ["build", ...(process.env.V16_FORGE_THREADS ? ["--threads", process.env.V16_FORGE_THREADS] : [])], { cwd: contractsDir });
    console.log("[deploy-v16] Running X Layer 196 EVM opcode guard...");
    runInherit("node", ["scripts/check-evm-opcodes.mjs"], { cwd: wtDir });

    // 5. Run DeployMainnet.s.sol (key passed via PRIVATE_KEY env var ONLY). Without --broadcast,
    // forge only simulates against the RPC and sends nothing.
    const childEnv = { ...process.env, PLATFORM_TREASURY };
    if (normalizedKey) childEnv.PRIVATE_KEY = normalizedKey;
    else delete childEnv.PRIVATE_KEY;
    if (simulate) {
      console.log("[deploy-v16] Simulating DeployMainnet.s.sol against " + opts.rpc + " (no --broadcast)...");
      runInherit(
        forge,
        [
          "script",
          "script/DeployMainnet.s.sol:DeployMainnet",
          "--rpc-url",
          opts.rpc,
          "--sender",
          deployer,
          "--evm-version",
          "cancun",
        ],
        { cwd: contractsDir, env: childEnv }
      );
      console.log("[deploy-v16] Simulation finished. No transactions were sent and no deployment file was written.");
      return;
    }
    if (!opts.resume) {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(stateDir, ".gitignore"), "*\n");
      fs.mkdirSync(stateBroadcast, { recursive: true });
      fs.mkdirSync(path.join(stateCache, scriptDir), { recursive: true });
    }
    fs.writeFileSync(
      stateMarker,
      JSON.stringify({ started: new Date().toISOString(), ...(opts.resume ? marker : { nonce }), commit: resolvedSha, deployer, worktree: wtDir }) + "\n",
    );
    restrict(stateDir);
    // Forge writes straight into the saved folder through these links, so nothing is lost if this process dies.
    fs.rmSync(path.join(contractsDir, "broadcast"), { recursive: true, force: true });
    fs.symlinkSync(stateBroadcast, path.join(contractsDir, "broadcast"));
    fs.mkdirSync(path.join(contractsDir, "cache"), { recursive: true });
    fs.rmSync(path.join(contractsDir, "cache", scriptDir), { recursive: true, force: true });
    fs.symlinkSync(path.join(stateCache, scriptDir), path.join(contractsDir, "cache", scriptDir));
    console.log("[deploy-v16] Broadcasting DeployMainnet.s.sol to " + opts.rpc + "...");
    runInherit(
      forge,
      [
        "script",
        "script/DeployMainnet.s.sol:DeployMainnet",
        "--rpc-url",
        opts.rpc,
        "--broadcast",
        "--slow",
        ...(opts.resume ? ["--resume"] : []),
        "--evm-version",
        "cancun",
      ],
      { cwd: contractsDir, env: childEnv }
    );
    broadcastSucceeded = true;

    // 6. Parse Foundry broadcast JSON
    const runFile = path.join(contractsDir, "broadcast", "DeployMainnet.s.sol", String(EXPECTED_CHAIN_ID), "run-latest.json");
    if (!fs.existsSync(runFile)) {
      throw new Error(`Expected Foundry broadcast artifact not found: ${runFile}`);
    }
    const runData = JSON.parse(fs.readFileSync(runFile, "utf8"));
    const receiptByHash = new Map();
    for (const r of runData.receipts || []) {
      if (r.transactionHash) receiptByHash.set(r.transactionHash.toLowerCase(), r);
    }

    const contracts = {};
    const deployments = {};
    const deploymentTransactions = [];
    let minBlock = Number.POSITIVE_INFINITY;
    let maxBlock = 0;

    for (const tx of runData.transactions || []) {
      const hash = tx.hash;
      const rcpt = hash ? receiptByHash.get(hash.toLowerCase()) : null;
      const block = rcpt ? toInt(rcpt.blockNumber) : 0;
      const gasUsed = rcpt ? toInt(rcpt.gasUsed) : 0;
      const effPrice = rcpt ? toBigIntVal(rcpt.effectiveGasPrice || 0) : 0n;
      const feeWei = (BigInt(gasUsed) * effPrice).toString();
      const status = rcpt?.status || "0x1";
      if (block > 0) {
        if (block < minBlock) minBlock = block;
        if (block > maxBlock) maxBlock = block;
      }

      const type = tx.transactionType || (tx.function ? "CALL" : "CREATE");
      const contractName = tx.contractName || null;
      const fnName = tx.function || null;
      const rawAddr = tx.contractAddress || rcpt?.contractAddress || null;
      const addr = rawAddr ? run(cast, ["to-check-sum-address", rawAddr]) : null;

      deploymentTransactions.push({
        type,
        contract: contractName,
        function: fnName,
        address: addr,
        hash,
        status,
        block,
        gasUsed,
        feeWei,
      });

      if (type === "CREATE" && contractName && addr) {
        contracts[contractName] = addr;
        deployments[contractName] = {
          address: addr,
          txHash: hash,
          blockNumber: block,
          gasUsed,
          sourcify: opts.skipSourcify ? "skipped" : "pending",
        };
      }
    }

    // Fetch HolderDividendPool implementation address on-chain from HolderDividendFactory
    if (!contracts.HolderDividendFactory) {
      throw new Error("HolderDividendFactory address missing from broadcast transactions");
    }
    const poolImpl = run(cast, [
      "call",
      contracts.HolderDividendFactory,
      "poolImplementation()(address)",
      "--rpc-url",
      opts.rpc,
    ]);
    contracts.HolderDividendPool = poolImpl;

  // Verify FeeRouter.quoteRoutesLocked() is true on-chain
  const routesLockedRaw = run(cast, ["call", contracts.FeeRouter, "quoteRoutesLocked()(bool)", "--rpc-url", opts.rpc]).trim();
  if (routesLockedRaw !== "true") {
    throw new Error(`FeeRouter.quoteRoutesLocked() expected true, got ${routesLockedRaw}`);
  }
  console.log(`[deploy-v16] Verified FeeRouter.quoteRoutesLocked() == true`);
    deployments.HolderDividendPoolImplementation = {
      address: poolImpl,
      txHash: deployments.HolderDividendFactory.txHash,
      blockNumber: deployments.HolderDividendFactory.blockNumber,
      sourcify: opts.skipSourcify ? "skipped" : "pending",
    };

    // Confirm all 7 contracts have live bytecode on-chain
    const requiredKeys = [
      "FeeRouter",
      "LpLocker",
      "LaunchpadTokenDeployer",
      "DirectLaunchFactory",
      "TaxRouter",
      "HolderDividendFactory",
      "HolderDividendPool",
    ];
    for (const k of requiredKeys) {
      if (!contracts[k]) throw new Error(`Missing deployed contract address for ${k}`);
      const code = run(cast, ["code", contracts[k], "--rpc-url", opts.rpc]);
      if (!code || code === "0x") throw new Error(`No bytecode on-chain for ${k} at ${contracts[k]}`);
    }

    // Exact LaunchpadToken creation bytecode, as embedded in the deployed LaunchpadTokenDeployer.
    const tokenCode = codeFromArtifact(path.join(contractsDir, "out", "LaunchpadToken.sol", "LaunchpadToken.json"));
    const tokenCodeOk = deployedCodeContains(run(cast, ["code", contracts.LaunchpadTokenDeployer, "--rpc-url", opts.rpc]), tokenCode);
    if (!tokenCodeOk) {
      console.error("[deploy-v16] WARNING: the built LaunchpadToken bytecode is not in the deployed LaunchpadTokenDeployer; it is left out of the deployment file");
    }

    // 7. Verify all 7 contracts on Sourcify (including LaunchpadTokenDeployer)
    if (!opts.skipSourcify) {
      console.log("[deploy-v16] Verifying all 7 contracts on Sourcify (chain 196)...");
      for (const target of SOURCIFY_TARGETS) {
        const addr = contracts[target.key];
        const depKey = target.deploymentKey || target.key;
        console.log(`[deploy-v16]   Verifying ${target.key} (${addr})...`);
        const status = verifyOnSourcify(contractsDir, addr, target.contractPath);
        deployments[depKey].sourcify = status;
        console.log(`[deploy-v16]   -> ${target.key}: ${status}`);
      }
    }

    // V1.6 read-only post-deploy checks. Recorded, not enforced, so a manifest is still written
    // if the deployed commit predates a V1.6 change.
    const tryCall = (addr, sig) => {
      try { return { ok: true, value: run(cast, ["call", addr, sig, "--rpc-url", opts.rpc]).trim() }; }
      catch (e) { return { ok: false, error: "call reverted or failed" }; }
    };
    const v16Checks = { ownership: {} };
    for (const k of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "LaunchpadTokenDeployer", "HolderDividendFactory"]) {
      const o = tryCall(contracts[k], "owner()(address)");
      const p = tryCall(contracts[k], "pendingOwner()(address)");
      v16Checks.ownership[k] = { owner: o.ok ? o.value : null, twoStep: p.ok, pendingOwner: p.ok ? p.value : null };
    }
    const card = tryCall(contracts.DirectLaunchFactory, "LAUNCH_OBSERVATION_CARDINALITY()(uint16)");
    const maxFee = tryCall(contracts.DirectLaunchFactory, "MAX_LAUNCH_FEE_OKB()(uint256)");
    v16Checks.launchObservationCardinality = card.ok ? card.value : null;
    v16Checks.maxLaunchFeeOKB = maxFee.ok ? maxFee.value.split(" ")[0] : null;
    v16Checks.allTwoStep = Object.values(v16Checks.ownership).every((x) => x.twoStep);
    console.log("[deploy-v16] V1.6 checks: two-step on all ownable = " + v16Checks.allTwoStep + ", LAUNCH_OBSERVATION_CARDINALITY = " + v16Checks.launchObservationCardinality + ", MAX_LAUNCH_FEE_OKB = " + v16Checks.maxLaunchFeeOKB);

    const deployBlock = Number.isFinite(minBlock) ? minBlock : 0;
    const result = {
      version: "1.6.0",
      chainId: EXPECTED_CHAIN_ID,
      network: "X Layer Mainnet",
      deployedAt: new Date().toISOString(),
      commit: resolvedSha,
      deployer,
      owner: deployer,
      buybackExecutor: deployer,
      platformTreasury: PLATFORM_TREASURY,
      deploymentBlock: deployBlock,
      deployBlock,
      deployEndBlock: maxBlock,
      finalizationBlock: maxBlock,
      contracts: {
        FeeRouter: contracts.FeeRouter,
        LpLocker: contracts.LpLocker,
        LaunchpadTokenDeployer: contracts.LaunchpadTokenDeployer,
        DirectLaunchFactory: contracts.DirectLaunchFactory,
        TaxRouter: contracts.TaxRouter,
        HolderDividendFactory: contracts.HolderDividendFactory,
        HolderDividendPool: contracts.HolderDividendPool,
      },
      deployments,
      deploymentTransactions,
      v16Checks,
      launchpadTokenCreationCode: tokenCodeOk ? tokenCode : null,
    };

    const tmpOut = `${outPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpOut, JSON.stringify(result, null, 2) + "\n", { mode: 0o644 });
    fs.renameSync(tmpOut, outPath);
    fs.rmSync(stateCache, { recursive: true, force: true }); // no longer needed; may hold an RPC API key
    console.log(`[deploy-v16] Wrote deployment manifest to ${outPath}`);
  } finally {
    if (!simulate) restrict(stateDir);
    // Always remove the temporary worktree (this removes the links, not the saved folder).
    try {
      run("git", ["-C", repoDir, "worktree", "remove", "--force", wtDir]);
    } catch {
      try {
        fs.rmSync(wtDir, { recursive: true, force: true });
      } catch {}
    }
    if (!simulate) {
      if (!broadcastSucceeded && fs.existsSync(stateDir)) {
        if (!opts.resume && nothingSent(nonce)) {
          fs.rmSync(stateDir, { recursive: true, force: true });
          console.error("[deploy-v16] Nothing was sent. Fix the problem and run the same command again.");
        } else {
          console.error(`[deploy-v16] Transactions may have been sent. Continue with the same command plus --resume (saved in ${stateDir}).`);
        }
      }
      dropLock(); // ${stateDir} and the deployment file are what prevent a second deployment
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`[deploy-v16] ERROR: ${err?.message || err}`);
  process.exit(1);
}
