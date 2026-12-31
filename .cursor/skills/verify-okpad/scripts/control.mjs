#!/usr/bin/env node
/**
 * Drive OKPad for verification. Never talks to mainnet with a key, never reads a real wallet key
 * from the repo, and never kills a process it did not start.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(skillDir, "../../..");
const runId = process.env.VERIFY_RUN_ID || "local";
const stateDir = process.env.VERIFY_STATE_DIR || `/tmp/okpad-verify-${runId}`;
const evidenceDir = process.env.VERIFY_EVIDENCE_DIR || path.join(skillDir, "artifacts", runId);
const appPort = process.env.VERIFY_APP_PORT || "3010";
const rpcPort = process.env.VERIFY_RPC_PORT || "8546";
const appUrl = `http://127.0.0.1:${appPort}`;
const rpcUrl = `http://127.0.0.1:${rpcPort}`;
const forkRpc = process.env.VERIFY_FORK_RPC || "https://rpc.xlayer.tech";
const factory = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe";

fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(evidenceDir, { recursive: true });

const pidFile = (name) => path.join(stateDir, `${name}.pid`);
const logFile = (name) => path.join(stateDir, `${name}.log`);

function write(file, text) {
  fs.writeFileSync(file, text);
}

function readPid(name) {
  try {
    return Number(fs.readFileSync(pidFile(name), "utf8").trim());
  } catch {
    return 0;
  }
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: opts.cwd || repoRoot,
    env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` },
    timeout: opts.timeout ?? 120000,
  });
  if (result.error && !result.stderr) result.stderr = String(result.error.message || result.error);
  return result;
}

async function rpc(method, params = []) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "rpc error");
  return json.result;
}

async function waitFor(label, fn, ms = 60000) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < ms) {
    try {
      if (await fn()) return;
    } catch (err) {
      last = String(err?.message || err);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} not ready${last ? `: ${last}` : ""}`);
}

function startLogged(name, cmd, args, opts = {}) {
  const out = fs.openSync(logFile(name), "w");
  const child = spawn(cmd, args, {
    cwd: opts.cwd || repoRoot,
    env: { ...process.env, ...(opts.env || {}), PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` },
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  write(pidFile(name), String(child.pid));
  return child.pid;
}

function parseAnvilKey(logPath) {
  const text = fs.readFileSync(logPath, "utf8");
  const match = text.match(/Private Keys\n=+\n\s*\(0\)\s+(0x[0-9a-fA-F]{64})/);
  if (!match) throw new Error("could not read the local fork test key from the anvil log");
  return match[1];
}

async function doctor() {
  const report = {
    node: process.version,
    forge: run("forge", ["--version"]).stdout.trim().split("\n")[0] || "missing",
    anvilPid: readPid("anvil"),
    appPid: readPid("app"),
    appUrl,
    rpcUrl,
    evidenceDir,
  };
  report.anvilUp = alive(report.anvilPid);
  report.appUp = alive(report.appPid);
  if (report.anvilUp) {
    report.chainId = await rpc("eth_chainId");
    report.block = await rpc("eth_blockNumber");
  }
  if (report.appUp) {
    const res = await fetch(appUrl);
    report.appStatus = res.status;
  }
  const text = JSON.stringify(report, null, 2);
  write(path.join(evidenceDir, "doctor.json"), text + "\n");
  console.log(text);
  if (!report.forge || report.forge === "missing") process.exit(1);
}

async function launch() {
  if (!alive(readPid("anvil"))) {
    startLogged("anvil", "anvil", [
      "--fork-url", forkRpc,
      "--chain-id", "196",
      "--port", rpcPort,
    ]);
  }
  await waitFor("local fork", async () => (await rpc("eth_chainId")) === "0xc4", 90000);

  if (!alive(readPid("app"))) {
    const web = path.join(repoRoot, "web");
    if (!fs.existsSync(path.join(web, "node_modules"))) {
      const install = run("npm", ["ci", "--ignore-scripts"], { cwd: web, timeout: 180000 });
      if (install.status !== 0) throw new Error(install.stderr || "npm ci failed");
    }
    startLogged("app", "npm", ["run", "dev", "--", "--port", appPort, "--hostname", "127.0.0.1"], {
      cwd: web,
      env: {
        NEXT_PUBLIC_XLAYER_RPC_URL: rpcUrl,
        NEXT_PUBLIC_MAINNET_RPC_URL: rpcUrl,
      },
    });
  }
  await waitFor("web app", async () => {
    const res = await fetch(`${appUrl}/?tab=launch`);
    return res.ok;
  }, 120000);
  console.log(`ready app=${appUrl} rpc=${rpcUrl}`);
}

async function driveLaunch() {
  const require = createRequire(path.join(repoRoot, "web/package.json"));
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${appUrl}/?tab=launch`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const heading = page.getByRole("heading", { name: "Launch a token" });
  await heading.waitFor({ timeout: 30000 });
  const shot = path.join(evidenceDir, "launch-connect.png");
  await page.screenshot({ path: shot, fullPage: true });
  const body = await page.locator("body").innerText();
  write(path.join(evidenceDir, "launch-connect.txt"), body);
  await browser.close();
  if (!/Connect a wallet to launch your token/.test(body)) {
    throw new Error("launch page did not show the connect-wallet step");
  }
  console.log(`launch page proof: ${shot}`);
}

async function forkLaunch() {
  const key = parseAnvilKey(logFile("anvil"));
  const fee = run("cast", ["call", factory, "launchFeeOKB()(uint256)", "--rpc-url", rpcUrl]);
  if (fee.status !== 0) throw new Error(fee.stderr || "launchFeeOKB failed");
  const feeWei = fee.stdout.trim().split(" ")[0];
  const salt = "0x" + Buffer.from(`${Date.now()}-${Math.random()}`).toString("hex").padEnd(64, "0").slice(0, 64);
  const send = run("cast", [
    "send", factory,
    "launch(string,string,string,address,uint8,bytes32,uint256)",
    "Verify Token", "VFY", "", "0x0000000000000000000000000000000000000000", "1", salt, "0",
    "--value", feeWei,
    "--private-key", key,
    "--rpc-url", rpcUrl,
    "--json",
  ], { timeout: 120000 });
  write(path.join(evidenceDir, "fork-launch.json"), send.stdout || send.stderr);
  if (send.status !== 0) throw new Error((send.stderr || send.stdout || "fork launch failed").slice(0, 2000));
  const receipt = JSON.parse(send.stdout);
  if (receipt.status !== "0x1" && receipt.status !== 1) throw new Error("fork launch receipt failed");
  console.log(`fork launch tx ${receipt.transactionHash}`);
}

function contracts() {
  const result = run("forge", [
    "test",
    "--match-contract", "OKPadQuoteRegistryTest|OKPadLpLockerTest",
    "--summary",
  ], { cwd: path.join(repoRoot, "contracts"), timeout: 300000 });
  const out = `${result.stdout}\n${result.stderr}`;
  write(path.join(evidenceDir, "contracts.txt"), out);
  process.stdout.write(out);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function cleanup() {
  for (const name of ["app", "anvil"]) {
    const pid = readPid(name);
    if (alive(pid)) {
      try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} }
    }
    try { fs.unlinkSync(pidFile(name)); } catch {}
  }
  console.log(`cleaned processes; evidence kept in ${evidenceDir}`);
}

const cmd = process.argv[2];
const commands = { doctor, launch, "drive-launch": driveLaunch, "fork-launch": forkLaunch, contracts, cleanup };
if (!commands[cmd]) {
  console.error("usage: control.mjs doctor|launch|drive-launch|fork-launch|contracts|cleanup");
  process.exit(1);
}
await commands[cmd]();
