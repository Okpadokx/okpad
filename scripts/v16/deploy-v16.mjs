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
 * - Refuses to run twice if the target output JSON or its lockfile already exists.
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

function main() {
  const opts = parseArgs(process.argv);
  const outPath = path.resolve(opts.out);
  const lockPath = `${outPath}.lock`;

  // Persistent copy of the Foundry broadcast folder, kept across worktree cleanup so a failed or
  // interrupted broadcast can be continued with --resume instead of redeploying.
  const stateDir = `${outPath}.broadcast`;
  const stateBroadcast = path.join(stateDir, "broadcast");
  const stateMarker = path.join(stateDir, "broadcast-started");
  const runRel = path.join("DeployMainnet.s.sol", String(EXPECTED_CHAIN_ID), "run-latest.json");

  const simulate = !opts.broadcast;
  if (opts.resume && simulate) throw new Error("--resume only applies to --broadcast runs");
  if (simulate && opts.allowLive) throw new Error("--allow-live only applies together with --broadcast");

  // 1. Refuse to run twice (atomic lock + existing output check). Simulation writes no manifest,
  // takes no lock and never touches broadcast state.
  if (fs.existsSync(outPath)) {
    throw new Error(`Refusing to run twice: deployment file already exists at ${outPath}`);
  }
  if (!simulate && !opts.resume && (fs.existsSync(stateMarker) || fs.existsSync(stateBroadcast))) {
    throw new Error(`A previous broadcast attempt exists at ${stateDir}; refusing a fresh deployment. Continue it with --resume.`);
  }
  if (opts.resume && !fs.existsSync(stateMarker)) {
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
      if (!opts.resume || alive) {
        throw new Error(`Refusing to run twice: deployment lockfile already exists at ${lockPath}${alive ? " (process still running)" : ""}`);
      }
      fs.writeFileSync(lockPath, `pid=${process.pid} resumed=${new Date().toISOString()}\n`);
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

  // 3. Create detached temporary worktree in /tmp so release/v1.5-auto is untouched
  const wtDir = `/tmp/okpad-v16-deploy-wt-${process.pid}-${Date.now()}`;
  let broadcastSucceeded = false;
  let contractsDirForSave = null;
  const saveBroadcast = () => {
    try {
      if (!contractsDirForSave) return;
      const src = path.join(contractsDirForSave, "broadcast");
      if (fs.existsSync(src)) {
        fs.mkdirSync(stateDir, { recursive: true });
        fs.cpSync(src, stateBroadcast, { recursive: true });
      }
    } catch (e) {
      console.error(`[deploy-v16] WARNING: could not save broadcast files: ${e?.message || e}`);
    }
  };
  const onSignal = (sig) => {
    console.error(`[deploy-v16] received ${sig}; saving broadcast files before exit`);
    saveBroadcast();
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  process.on("SIGINT", () => onSignal("SIGINT"));
  process.on("SIGHUP", () => onSignal("SIGHUP"));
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
    contractsDirForSave = contractsDir;
    if (opts.resume) {
      const savedRun = path.join(stateBroadcast, runRel);
      if (!fs.existsSync(savedRun)) {
        throw new Error(`--resume: saved broadcast file missing at ${savedRun}. If the run was killed mid-broadcast, recover run-latest.json from the leftover /tmp/okpad-v16-deploy-wt-* worktree into that path, then rerun with --resume.`);
      }
      fs.cpSync(stateBroadcast, path.join(contractsDir, "broadcast"), { recursive: true });
      console.log(`[deploy-v16] Resuming previous broadcast from ${savedRun}`);
    }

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
        if (fs.existsSync(src)) fs.cpSync(src, path.join(contractsDir, d), { recursive: true });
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
    fs.mkdirSync(stateDir, { recursive: true });
    if (!opts.resume) fs.writeFileSync(stateMarker, "started=" + new Date().toISOString() + "\n");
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
    saveBroadcast();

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
    };

    const tmpOut = `${outPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpOut, JSON.stringify(result, null, 2) + "\n", { mode: 0o644 });
    fs.renameSync(tmpOut, outPath);
    console.log(`[deploy-v16] Wrote deployment manifest to ${outPath}`);
  } finally {
    // Keep a copy of the broadcast files (including partial ones) before the worktree is removed.
    // Simulations never write broadcast state.
    if (!simulate) saveBroadcast();
    // Always remove temporary worktree cleanly; keep lockfile if broadcast ran so script cannot run twice
    try {
      run("git", ["-C", repoDir, "worktree", "remove", "--force", wtDir]);
    } catch {
      try {
        fs.rmSync(wtDir, { recursive: true, force: true });
      } catch {}
    }
    const broadcastWasStarted = !simulate && fs.existsSync(stateMarker);
    if (!broadcastSucceeded && !broadcastWasStarted && fs.existsSync(lockPath)) {
      try {
        fs.unlinkSync(lockPath);
      } catch {}
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`[deploy-v16] ERROR: ${err?.message || err}`);
  process.exit(1);
}
