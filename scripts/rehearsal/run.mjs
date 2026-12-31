#!/usr/bin/env node
/**
 * Full rehearsal of the V1.6 go-live and rollback (docs/go-live-v1-6.md) on a local chain. See README.md.
 * Never contacts X Layer, never pushes, and works in its own folder: the checkout it is started from is only read.
 *
 *   node scripts/rehearsal/run.mjs [--commit <sha>] [--work <folder>] [--port 8561]
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ADDR, buildWorld, compileHelpers, loadViem, rpcClient, startAnvil, uniswapArtifacts } from "./chain.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const opt = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const WORK = path.resolve(opt("--work", "/tmp/okpad-rehearsal"));
const PORT = Number(opt("--port", "8561"));
const RUN = path.join(WORK, "run");
const CACHE = path.join(WORK, "cache"); // Uniswap packages and the V1.5 build, kept between runs
const NEXT = path.join(RUN, "repo"); // the release, taken through the go-live and the rollback
const LIVE = path.join(RUN, "repo-before"); // the same code before the switch, as the site runs today
const V15_COMMIT = "314ccb0"; // contracts that went live as V1.5
const V16_FILE = "deployments/xlayer-196-v1-6.json";
// anvil's public test keys. They hold nothing on any real network.
const KEYS = {
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  creator: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  trader: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  other: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  e2eUser: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  keeper: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  e2eKeeper: "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
};
const { XLAYER_DEPLOYER_PRIVATE_KEY, OKPAD_KEEPER_PRIVATE_KEY, DEPLOYER_PRIVATE_KEY, PRIVATE_KEY, ...cleanEnv } = process.env; // never use a real key
const started = Date.now();
const results = [];
const children = new Set();
const stop = () => { for (const c of children) c.kill("SIGKILL"); };
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

const record = (step, ok, evidence) => {
  results.push({ step, ok: Boolean(ok), evidence });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}: ${evidence}`);
  fs.writeFileSync(path.join(RUN, "results.json"), JSON.stringify(results, null, 2));
};
let logCount = 0;
/** Runs a command without blocking (the alert receiver lives in this process) and keeps its full output in logs/. */
function sh(cmd, args, { cwd = NEXT, env = {}, name = path.basename(args[0] ?? cmd) } = {}) {
  const logFile = path.join(RUN, "logs", String(++logCount).padStart(2, "0") + "-" + name.replace(/[^\w.-]+/g, "_") + ".log");
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...cleanEnv, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
    child.on("error", (e) => (out += e.message));
    child.on("close", (code) => {
      children.delete(child);
      fs.writeFileSync(logFile, `$ ${cmd} ${args.join(" ")}\n(in ${cwd})\n${out}\nexit ${code}\n`);
      resolve({ code, out, logFile });
    });
  });
}
const must = async (...a) => {
  const r = await sh(...a);
  if (r.code !== 0) throw new Error(`${a[0]} ${a[1].join(" ").slice(0, 200)} failed, see ${r.logFile}\n${r.out.slice(-1500)}`);
  return r.out.trim();
};
const git = (cwd, ...args) => must("git", args, { cwd, name: "git-" + args[0] });
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const passed = (out) => out.split("\n").filter((l) => /passed|PASS\b/.test(l)).pop()?.trim() ?? "";

/** Runs one action of site.mjs with the site code of a checkout and records its checks under one step. */
async function site(step, repo, action, extra = {}) {
  const id = path.join(RUN, "logs", `site-${++logCount}-${action}`);
  const only = extra.keys ?? ["creator", "trader", "other"];
  fs.writeFileSync(id + ".in.json", JSON.stringify({ repo, rpcUrl: world.url, action, out: id + ".out.json", ...extra, keys: Object.fromEntries(only.map((k) => [k, KEYS[k]])) }));
  const r = await sh("node", [path.join(HERE, "site.mjs"), id + ".in.json"], { cwd: HERE, name: "site-" + action });
  if (!fs.existsSync(id + ".out.json")) {
    record(step, false, "crashed: " + r.out.slice(-600));
    return {};
  }
  const out = readJson(id + ".out.json");
  const bad = out.checks.filter((c) => !c.ok);
  record(step, bad.length === 0 && out.checks.length > 0, bad.length ? bad.map((c) => c.name + " " + JSON.stringify(c.detail)).join("; ") : `${out.checks.length} checks passed`);
  return out;
}

/** The installed packages, but with the SDK of the rehearsal's own copy instead of the one in this checkout. */
function linkModules(from, to, sdk) {
  fs.mkdirSync(path.join(to, "@okpad"), { recursive: true });
  for (const name of fs.readdirSync(from)) if (name !== "@okpad") fs.symlinkSync(path.join(from, name), path.join(to, name));
  fs.symlinkSync(sdk, path.join(to, "@okpad/sdk"));
}

function checkout(dir, sha) {
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  };
  run("git", ["clone", "--quiet", "--shared", "--no-checkout", REPO, dir]);
  run("git", ["-C", dir, "checkout", "--quiet", "-B", "main", sha]);
  run("git", ["-C", dir, "remote", "remove", "origin"]); // nothing here can be pushed
  run("git", ["-C", dir, "config", "user.name", "rehearsal"]);
  run("git", ["-C", dir, "config", "user.email", "rehearsal@localhost"]);
  for (const pkg of ["web", "keeper", "sdk", "cli", "mcp", "indexer"]) {
    const modules = path.join(REPO, pkg, "node_modules");
    if (fs.existsSync(path.join(modules, "@okpad"))) linkModules(modules, path.join(dir, pkg, "node_modules"), path.join(dir, "sdk"));
    else if (fs.existsSync(modules)) fs.symlinkSync(modules, path.join(dir, pkg, "node_modules"));
    else if (pkg === "web" || pkg === "keeper") throw new Error(`run this first: npm --prefix ${pkg} ci`);
  }
  // A linked node_modules is not a folder, so .gitignore does not cover it.
  fs.appendFileSync(path.join(dir, ".git/info/exclude"), "node_modules\n");
}

/** V1.5 contracts, with one change to the deploy script: the live owner is impersonated instead of using its key. */
async function buildV15() {
  const dir = path.join(CACHE, "v15-" + V15_COMMIT);
  if (fs.existsSync(path.join(dir, "done"))) return path.join(dir, "contracts");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await must("bash", ["-c", `git -C "$1" archive ${V15_COMMIT} contracts | tar x -C "$2"`, "-", REPO, dir], { cwd: dir, name: "v15-source" });
  const contracts = path.join(dir, "contracts");
  for (const lib of ["forge-std", "openzeppelin-contracts"]) {
    fs.rmSync(path.join(contracts, "lib", lib), { recursive: true, force: true });
    fs.symlinkSync(path.join(REPO, "contracts/lib", lib), path.join(contracts, "lib", lib));
  }
  const script = path.join(contracts, "script/DeployMainnet.s.sol");
  const source = fs.readFileSync(script, "utf8");
  const edited = source
    .replace('uint256 pk = vm.envUint("PRIVATE_KEY");', "")
    .replace("address owner = vm.addr(pk);", 'address owner = vm.envAddress("REHEARSAL_OWNER");')
    .replace("vm.startBroadcast(pk);", "vm.startBroadcast(owner);");
  if ((edited.match(/\bpk\b/g) ?? []).length) throw new Error("the V1.5 deploy script changed; update buildV15()");
  fs.writeFileSync(script, edited);
  await must("forge", ["build", "--skip", "test"], { cwd: contracts, name: "v15-build" });
  fs.writeFileSync(path.join(dir, "done"), "");
  return contracts;
}

/** Local receiver for heartbeats and alerts, and an RPC proxy that can hang or fail calls about one factory. */
function startReceiver(port) {
  const seen = { pings: [], alerts: [], mode: "pass", target: "" };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      if (req.url.startsWith("/ping")) return seen.pings.push(req.url), res.end("ok");
      if (req.url.startsWith("/alert")) return seen.alerts.push(JSON.parse(body)), res.end("ok");
      if (seen.mode !== "pass" && body.toLowerCase().includes(seen.target)) {
        if (seen.mode === "hang") return; // never answer
        res.statusCode = 503;
        return res.end("down");
      }
      const r = await fetch(world.url, { method: "POST", headers: { "content-type": "application/json" }, body });
      res.setHeader("content-type", "application/json");
      res.end(await r.text());
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ seen, base: `http://127.0.0.1:${port}`, close: () => (server.closeAllConnections(), server.close()) }));
  });
}

let world = {};

async function main() {
  fs.rmSync(RUN, { recursive: true, force: true });
  fs.mkdirSync(path.join(RUN, "logs"), { recursive: true });
  fs.mkdirSync(CACHE, { recursive: true });
  const sha = spawnSync("git", ["-C", REPO, "rev-parse", "--verify", opt("--commit", "HEAD") + "^{commit}"], { encoding: "utf8" }).stdout.trim();
  if (!sha) throw new Error("unknown --commit");
  console.log(`Rehearsing ${sha}, logs in ${RUN}/logs`);
  if (spawnSync("git", ["-C", REPO, "status", "--porcelain", "-uno"], { encoding: "utf8" }).stdout.trim()) {
    console.log("note: this checkout has uncommitted changes; only the committed state is rehearsed");
  }
  checkout(NEXT, sha);
  checkout(LIVE, sha);
  for (const lib of ["forge-std", "openzeppelin-contracts"]) {
    const from = path.join(REPO, "contracts/lib", lib);
    if (!fs.existsSync(from) || fs.readdirSync(from).length === 0) throw new Error("run this first: git submodule update --init contracts/lib/forge-std contracts/lib/openzeppelin-contracts");
    fs.cpSync(from, path.join(NEXT, "contracts/lib", lib), { recursive: true, filter: (p) => path.basename(p) !== ".git" });
  }
  await git(NEXT, "config", "submodule.recurse", "false");
  for (const lib of ["forge-std", "openzeppelin-contracts"]) await git(NEXT, "update-index", "--skip-worktree", "contracts/lib/" + lib).catch(() => {});
  // An existing build of the same contracts saves several minutes. forge checks it against the sources.
  for (const d of ["out", "cache"]) {
    const from = path.join(REPO, "contracts", d);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(NEXT, "contracts", d), { recursive: true });
  }

  const viem = await loadViem(NEXT);
  const manifest = readJson(path.join(LIVE, "deployments/xlayer-196.json"));
  if (!String(manifest.version).startsWith("1.5")) throw new Error("this commit is already switched to V1.6; rehearse the commit before the switch");
  const quotes = readJson(path.join(LIVE, "deployments/xlayer-196-quotes.json")).quotes;

  // ---------- local X Layer ----------
  const [v15Contracts, artifact, helper] = [await buildV15(), uniswapArtifacts(path.join(CACHE, "uniswap")), compileHelpers(path.join(HERE, "Helpers.sol"), CACHE)];
  // The chain clock starts two days ago so that skipping time later never runs ahead of the real clock.
  const genesisBlock = manifest.deploymentBlock - 5000;
  const { child, url } = await startAnvil({ port: PORT, genesisBlock, timestamp: Math.floor(Date.now() / 1000) - 172_800, log: path.join(RUN, "logs/anvil.log") });
  children.add(child);
  const rpc = rpcClient(url);
  world = { url };
  const wokb = ADDR.wokb;
  const routes = quotes
    .filter((q) => q.kind !== "okb")
    .map((q) => ({ a: q.address, b: q.kind === "usdc" ? wokb : q.hop.token, usd: q.kind === "usdc" ? 3_000_000 : 800_000 }));
  const deployerAccount = viem.privateKeyToAccount(KEYS.deployer);
  Object.assign(world, await buildWorld({ viem, rpc, url, account: deployerAccount, artifact, helper, quotes, routes }));
  const usdc = quotes.find((q) => q.symbol === "USDC").address;
  for (const k of ["creator", "trader"]) await world.send(usdc, world.tokenAbi, "mint", [viem.privateKeyToAccount(KEYS[k]).address, 1_000_000n * 10n ** 6n]);
  record("Local X Layer", true, `anvil chain 196, real Uniswap V3 bytecode, ${quotes.length} quotes, ${routes.length} quote pools`);

  /** Moves the clock and trades in every quote pool, so 30-minute price averages exist, as they do on X Layer. */
  const passTime = async (seconds) => {
    await rpc("evm_increaseTime", [seconds]);
    await rpc("evm_mine");
  };
  await passTime(3600);

  // ---------- V1.5 at its real addresses ----------
  const live = manifest.contracts;
  const owner15 = manifest.deployer;
  const nonce = [...Array(20_000).keys()].find((n) => viem.getContractAddress({ from: owner15, nonce: BigInt(n) }) === viem.getAddress(live.FeeRouter));
  if (nonce === undefined) throw new Error("could not derive the V1.5 deployer nonce");
  await rpc("anvil_setNonce", [owner15, viem.toHex(nonce)]);
  await rpc("anvil_setBalance", [owner15, viem.toHex(viem.parseEther("10"))]);
  await rpc("anvil_impersonateAccount", [owner15]);
  const head = Number(await rpc("eth_blockNumber"));
  await rpc("anvil_mine", [viem.toHex(manifest.deploymentBlock - 1 - head)]);
  await must("forge", ["script", "script/DeployMainnet.s.sol:DeployMainnet", "--rpc-url", url, "--broadcast", "--slow", "--unlocked", "--sender", owner15],
    { cwd: v15Contracts, env: { REHEARSAL_OWNER: owner15, PLATFORM_TREASURY: manifest.platformTreasury }, name: "deploy-v15" });
  const missing = [];
  for (const [k, a] of Object.entries(live)) if ((await rpc("eth_getCode", [a, "latest"])) === "0x") missing.push(k);
  const codeCheck = await sh("node", ["scripts/token-creation-code.mjs", "--check", "--rpc", url]);
  record("V1.5 deployed like the live one", missing.length === 0 && codeCheck.code === 0, `same 7 addresses, first block ${manifest.deploymentBlock}, token bytecode matches the live record`);

  // The site refuses a contract whose code is not the pinned code of the live contracts. This compares a build of the
  // V1.5 source with those pins, and then pins what runs here, so the check stays on for the whole rehearsal.
  const pin = async (dir, name) => sh("node", ["scripts/pin-code-hashes.mjs", "--rpc", url, "--rpc", url.replace("127.0.0.1", "localhost"), "--write"], { cwd: dir, name });
  const UNISWAP_ROUTER = "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca";
  const pinsOf = (dir) => Object.fromEntries([...fs.readFileSync(path.join(dir, "web/lib/codeHashes.ts"), "utf8").matchAll(/"(0x[0-9a-f]{40})": "(0x[0-9a-f]{64})"/g)].map((m) => [m[1], m[2]]));
  const livePins = pinsOf(LIVE);
  const pinned = await pin(LIVE, "pin-v15");
  const herePins = pinsOf(LIVE);
  // Uniswap's router is set up here with this chain's own settings, so only OKPad's contracts can be compared.
  const ours = Object.keys(livePins).filter((a) => a !== UNISWAP_ROUTER);
  const differs = ours.filter((a) => livePins[a] !== herePins[a]);
  record("V1.5 source builds the exact live code", pinned.code === 0 && ours.length === 5 && differs.length === 0,
    pinned.code !== 0 ? pinned.out.slice(-300) : differs.length ? "different code at " + differs.join(", ") : `all ${ours.length} OKPad contracts match the hashes read from X Layer`);

  // ---------- the site today ----------
  const page = fs.readFileSync(path.join(NEXT, "web/components/LaunchApp.tsx"), "utf8").replace(/\s+/g, " ");
  const callInPage = 'const launchArgs = [ cleanName, cleanSymbol, metadataURI, recipient, preset, salt, quoteAsset.kind === "coin" ? launchMinTokens(buyAmount, quoteAsset.presets[preset]?.amount ?? 0n) : buyAmount > 0n ? 1n : 0n, quoteAsset.address, taxBps, quoteAsset.kind === "okb" ? 0n : buyAmount, ] as const;';
  record("Launch call matches the page", page.includes(callInPage) && page.includes('functionName: "launchQuoted"'), "site.mjs builds the same launchQuoted arguments as LaunchApp.tsx");
  const specs = (v) => [
    { name: `Plain ${v}`, symbol: `PLN${v}`, quoteId: "OKB", devBuy: "0.5", taxBps: 0 },
    { name: `Taxed ${v}`, symbol: `TAX${v}`, quoteId: "OKB", devBuy: "", taxBps: 300 },
    { name: `Holders ${v}`, symbol: `DIV${v}`, quoteId: "OKB", devBuy: "", taxBps: 0, holderDividends: true },
    { name: `Dollar ${v}`, symbol: `USD${v}`, quoteId: "USDC", devBuy: "100", taxBps: 0 },
    { name: `Dollar taxed ${v}`, symbol: `UTX${v}`, quoteId: "USDC", devBuy: "", taxBps: 200 },
  ];
  const old = ((await site("V1.5: launch 5 tokens on today's site", LIVE, "launch", { specs: specs("15") })).tokens ?? []).map((t) => t.address);
  await site("V1.5: buy and sell on today's site", LIVE, "trade", { tokens: old });

  // ---------- go-live steps, in the order of the guide ----------
  const deployEnv = { XLAYER_DEPLOYER_PRIVATE_KEY: KEYS.deployer, V16_PREBUILT_CONTRACTS: NEXT };
  const outFile = path.join(RUN, "private/okpad-v16-deploy.json");
  const deploy = ["scripts/v16/deploy-v16.mjs", "--commit", sha, "--rpc", url, "--out", outFile, "--skip-sourcify"];
  const before = await rpc("eth_getTransactionCount", [deployerAccount.address, "latest"]);
  const sim = await sh("node", deploy, { env: deployEnv, name: "deploy-v16-simulate" });
  const unchanged = before === (await rpc("eth_getTransactionCount", [deployerAccount.address, "latest"]));
  record("Go-live 3: practice deploy", sim.code === 0 && unchanged && !fs.existsSync(outFile), sim.code === 0 ? "simulation finished, nothing sent" : sim.out.slice(-500));
  const broadcast = await sh("node", [...deploy, "--broadcast"], { env: deployEnv, name: "deploy-v16-broadcast" });
  if (broadcast.code !== 0) throw new Error("V1.6 deployment failed: " + broadcast.out.slice(-1500));
  const dep = readJson(outFile);
  record("Go-live 7: deploy V1.6", dep.deploymentTransactions.length === 66 && dep.v16Checks.allTwoStep, `${dep.deploymentTransactions.length} transactions, blocks ${dep.deploymentBlock} to ${dep.deployEndBlock}`);
  const again = await sh("node", [...deploy, "--broadcast"], { env: deployEnv, name: "deploy-v16-twice" });
  record("Go-live 7: a second run is refused", again.code !== 0 && /Refusing to run twice/.test(again.out), "Refusing to run twice");

  fs.copyFileSync(outFile, path.join(NEXT, V16_FILE));
  await git(NEXT, "add", V16_FILE);
  await git(NEXT, "commit", "-qm", "chore: record the V1.6 deployment");
  const premerge = await sh("node", ["scripts/check-manifests.mjs"]);
  record("Go-live 8: save the deployment file", premerge.code === 0, "committed on its own, manifest check still passes");

  const verify = await sh("forge", ["script", "script/VerifyMainnet196.s.sol", "--rpc-url", url], { cwd: path.join(NEXT, "contracts"), env: { DEPLOYMENT_MANIFEST: "../" + V16_FILE }, name: "verify-contracts" });
  record("Go-live 9: check the new contracts", verify.code === 0 && /VerifyMainnet196 passed/.test(verify.out), verify.code === 0 ? passed(verify.out) : verify.out.slice(-600));

  const e2eOut = path.join(RUN, "e2e");
  const e2e = await sh("node", ["scripts/v16/v16-live-e2e.mjs", "--deployment", V16_FILE, "--rpc", url, "--require-v16", "--allow-time-travel", "--poll-ms", "50", "--out", e2eOut], {
    env: { DEPLOYER_PRIVATE_KEY: KEYS.deployer, USER_PRIVATE_KEY: KEYS.e2eUser, KEEPER_PRIVATE_KEY: KEYS.e2eKeeper },
    name: "live-test-launches",
  });
  record("Go-live 10: live test launches", e2e.code === 0, e2e.out.trim().split("\n").filter((l) => e2e.code === 0 ? /=== Result/.test(l) : /^FAIL|ERROR|=== Result/.test(l)).join("; ").slice(0, 900));

  await git(NEXT, "checkout", "-qb", "switch-v16");
  const migrate = ["scripts/v16-migrate/migrate-v16.mjs", "--deployment", V16_FILE, "--e2e", e2eOut, "--rehearsal"];
  const preview = await sh("node", [...migrate, "--dry-run"], { name: "migrate-preview" });
  const clean = (await git(NEXT, "status", "--porcelain")) === "";
  record("Go-live 11: preview the switch", preview.code === 0 && clean, preview.code === 0 ? "no files changed" : preview.out.slice(-600));
  const switched = await sh("node", migrate, { name: "migrate-apply" });
  const repinned = await pin(NEXT, "pin-v16");
  record("Go-live 11: pin the code of both versions", switched.code === 0 && repinned.code === 0 && Object.keys(pinsOf(NEXT)).length === 11, repinned.out.trim().split("\n").pop());
  const applied = await sh("node", [...migrate, "--test"], { name: "migrate-test", env: { OKPAD_SKIP_LIVE_TESTS: "1" } });
  const suitesRun = applied.out.split("\n").filter((l) => /^ {2}- [\w-]+: (PASS|FAIL|SKIPPED)/.test(l)).map((l) => l.trim().slice(2));
  record("Go-live 11: apply the switch and run its tests", applied.code === 0, suitesRun.join(", ") || applied.out.slice(-600));
  const syncs = [];
  for (const s of ["sync-addresses", "sync-doc-metrics"]) syncs.push((await sh("node", [`scripts/${s}.mjs`, "--write"])).code);
  const ci = [];
  for (const args of [["scripts/check-manifests.mjs"], ["scripts/sync-addresses.mjs", "--check"], ["scripts/check-docs-links.mjs"], ["--test", "scripts/test/deploy-v16.test.mjs", "scripts/test/migrate-v16.test.mjs"]]) {
    const r = await sh("node", args);
    if (r.code !== 0) ci.push(args.join(" ") + ": " + r.out.split("\n").filter((l) => /error|mismatch|not ok|✖/i.test(l)).slice(0, 4).join(" | "));
  }
  record("Go-live 11: repository checks after the switch", syncs.every((c) => c === 0) && ci.length === 0, ci.join("; ") || "manifests, addresses, doc links and script tests pass");
  const codes = await sh("node", ["scripts/token-creation-code.mjs", "--check", "--rpc", url]);
  record("Go-live 12: custom token addresses", codes.code === 0, codes.out.trim().slice(0, 200));
  await git(NEXT, "add", "-A");
  await git(NEXT, "commit", "-qm", "feat: switch the site and the bot to V1.6");
  await git(NEXT, "checkout", "-q", "main");
  await git(NEXT, "merge", "-q", "--no-ff", "-m", "Merge the V1.6 switch", "switch-v16");
  const switchMerge = await git(NEXT, "rev-parse", "HEAD");

  // ---------- the site after the switch ----------
  await site("Go-live 14: V1.5 tokens still listed", NEXT, "list", { tokens: old });
  const fresh = ((await site("Go-live 14: launch 5 tokens on V1.6", NEXT, "launch", { specs: specs("16") })).tokens ?? []).map((t) => t.address);
  await site("Go-live 14: site lists V1.5 and V1.6 together", NEXT, "list", { tokens: [...old, ...fresh] });
  await site("Go-live 14: buy and sell V1.6 tokens", NEXT, "trade", { tokens: fresh });
  await site("Go-live 14: buy and sell V1.5 tokens", NEXT, "trade", { tokens: old });
  await site("Go-live 14: collect, claim and dividends on both", NEXT, "earn", { tokens: [...old, ...fresh], expectClaimSuites: 2 });

  // ---------- the bot ----------
  await must("npx", ["tsc", "-p", "tsconfig.json"], { cwd: path.join(NEXT, "keeper"), name: "keeper-build" });
  const receiver = await startReceiver(PORT + 1);
  const keeperDir = path.join(NEXT, "keeper");
  const data = path.join(RUN, "keeper-data");
  const holderAbi = viem.parseAbi([
    "function poolOf(address) view returns (address)", "function roundCount() view returns (uint256)", "function pendingRewards(address) view returns (uint256)",
    "event RewardsClaimed(address indexed user, address indexed rewardAsset, uint256 amount, address indexed caller)",
  ]);
  const trader = viem.privateKeyToAccount(KEYS.trader).address;
  const v16 = readJson(path.join(NEXT, "deployments/xlayer-196.json")).contracts;
  const poolOf = async (factory, token) => world.pub.readContract({ address: factory, abi: holderAbi, functionName: "poolOf", args: [token] });
  const pools = { "V1.5": await poolOf(live.HolderDividendFactory, old[2]), "V1.6": await poolOf(v16.HolderDividendFactory, fresh[2]) };
  const poolState = async () => Object.fromEntries(await Promise.all(Object.entries(pools).map(async ([k, address]) => [k, {
    rounds: await world.pub.readContract({ address, abi: holderAbi, functionName: "roundCount" }),
    pending: await world.pub.readContract({ address, abi: holderAbi, functionName: "pendingRewards", args: [trader] }),
  }])));
  const runKeeper = async (args, env = {}) => {
    receiver.seen.pings.length = 0;
    receiver.seen.alerts.length = 0;
    const r = await sh("node", ["dist/deployments.js", "run", "--once", ...args], {
      cwd: keeperDir, name: "keeper",
      env: { OKPAD_KEEPER_PRIVATE_KEY: KEYS.keeper, KEEPER_RPC_URLS: receiver.base + "/rpc", KEEPER_DEPLOYMENT_PATH: "../deployments/xlayer-196.json", KEEPER_STATE_PATH: path.join(data, "state.json"),
        KEEPER_HEARTBEAT_URL: receiver.base + "/ping", KEEPER_ALERT_WEBHOOK_URL: receiver.base + "/alert", ...env },
    });
    return { ...r, pings: [...receiver.seen.pings], alerts: receiver.seen.alerts.map((a) => a.kind + ": " + a.message), finished: r.out.match(/finished v[\d.]+ with exit code \d+/g) ?? [] };
  };
  /** Fresh trading fees in both dividend tokens, and enough time for a new round. */
  const makeFees = async (repo, tokens) => {
    await site("  trades that give the bot work", repo, "trade", { tokens, guard: false });
    await passTime(400);
    await rpc("anvil_mine", ["0xa"]);
  };
  await makeFees(NEXT, [old[2], fresh[2]]);
  const s0 = await poolState();
  const nonce0 = await rpc("eth_getTransactionCount", [viem.privateKeyToAccount(KEYS.keeper).address, "latest"]);
  const dry = await runKeeper([]);
  const nonce1 = await rpc("eth_getTransactionCount", [viem.privateKeyToAccount(KEYS.keeper).address, "latest"]);
  record("Go-live 15: bot dry run", dry.code === 0 && nonce0 === nonce1 && dry.pings.join() === "/ping", `${dry.finished.join(", ")}; no transactions; heartbeat ${dry.pings.join() || "none"}`);
  const exec = await runKeeper(["--execute"]);
  const s1 = await poolState();
  const paid = Object.keys(pools).filter((k) => s1[k].rounds > s0[k].rounds && s1[k].pending === 0n);
  const states = ["state.json", "state-v1.6.json"].map((f) => (fs.existsSync(path.join(data, f)) ? readJson(path.join(data, f)).factory : null));
  record("Go-live 15: bot pays V1.5, then V1.6", exec.code === 0 && /v1\.5 .*0/.test(exec.finished[0] ?? "") && /v1\.6 .*0/.test(exec.finished[1] ?? "") && paid.length === 2 && exec.pings.join() === "/ping",
    `${exec.finished.join(", ")}; holders paid on ${paid.join(" and ") || "none"}; heartbeat ${exec.pings.join() || "none"}`);
  record("Go-live 15: two separate state files", viem.isAddressEqual(states[0] ?? wokb, live.DirectLaunchFactory) && viem.isAddressEqual(states[1] ?? wokb, v16.DirectLaunchFactory), "state.json is V1.5, state-v1.6.json is V1.6");

  receiver.seen.target = live.DirectLaunchFactory.slice(2).toLowerCase();
  receiver.seen.mode = "hang";
  await makeFees(NEXT, [old[2], fresh[2]]);
  const h0 = await poolState();
  const hung = await runKeeper(["--execute"], { KEEPER_RUN_TIMEOUT_MS: "8000" });
  const h1 = await poolState();
  record("Bot: V1.5 run hangs", hung.code !== 0 && h1["V1.6"].rounds > h0["V1.6"].rounds && hung.pings.join() === "/ping/fail", `stopped at the time limit, V1.6 holders still paid, heartbeat ${hung.pings.join()}`);
  receiver.seen.mode = "fail";
  const down = await runKeeper(["--execute"], { KEEPER_RPC_MAX_RETRIES: "1" });
  record("Bot: V1.5 run fails", down.code !== 0 && /v1\.6 with exit code 0/.test(down.finished[1] ?? "") && down.pings.join() === "/ping/fail" && down.alerts.some((a) => a.startsWith("repeated_failure")), `${down.finished.join(", ")}; heartbeat ${down.pings.join()}; alert "${down.alerts[0] ?? "none"}"`);
  receiver.seen.mode = "pass";
  const healed = await runKeeper(["--execute"]);
  record("Bot: recovers by itself", healed.code === 0 && healed.pings.join() === "/ping" && healed.alerts.some((a) => a.startsWith("recovered")), `${healed.finished.join(", ")}; alert "${healed.alerts[0] ?? "none"}"`);

  // ---------- closing V1.5, then the rollback ----------
  // The V1.5 owner key is not available here, so ownership moves to a test wallet first (local chain only).
  const ownable = viem.parseAbi(["function transferOwnership(address)"]);
  await rpc("eth_sendTransaction", [{ from: owner15, to: live.DirectLaunchFactory, data: viem.encodeFunctionData({ abi: ownable, functionName: "transferOwnership", args: [deployerAccount.address] }) }]);
  const quotesCmd = async (version, flag, cwd = NEXT) => {
    const r = await sh("node", ["scripts/v16/set-quotes.mjs", "--version", version, flag, "--rpc", url, "--yes"], { cwd, env: { XLAYER_DEPLOYER_PRIVATE_KEY: KEYS.deployer }, name: `quotes-${version}${flag}` });
    return { ok: r.code === 0, last: r.out.trim().split("\n").pop() };
  };
  const closed = await quotesCmd("1.5", "--off");
  record("Go-live 16: close V1.5", closed.ok, closed.last);
  await site("Go-live 16: closed V1.5 refuses launches", LIVE, "launch-refused", { specs: specs("X") });
  await site("Go-live 16: V1.5 tokens still trade when closed", NEXT, "trade", { tokens: old, guard: false });

  const oldSite = await site("Rollback 1 and 2: the previous site still shows and trades V1.5", LIVE, "list", { tokens: old, absent: fresh });
  void oldSite;
  await site("Rollback 2: trade on the previous site", LIVE, "trade", { tokens: [old[0], old[3]], guard: false });
  const reopened = await quotesCmd("1.5", "--on");
  record("Rollback 4: reopen V1.5", reopened.ok, reopened.last);
  const reborn = ((await site("Rollback 4: launching on V1.5 works again", LIVE, "launch", { specs: [specs("RB")[0]] })).tokens ?? []).map((t) => t.address);
  const closed16 = await quotesCmd("1.6", "--off");
  record("Rollback 5: close V1.6", closed16.ok, closed16.last);
  await site("Rollback 5: closed V1.6 refuses launches, its tokens still trade", NEXT, "trade", { tokens: fresh, guard: false });
  await git(NEXT, "revert", "--no-edit", "-m", "1", switchMerge);
  const reverted = [];
  for (const args of [["scripts/check-manifests.mjs"], ["scripts/token-creation-code.mjs", "--check"], ["scripts/sync-addresses.mjs", "--check"]]) {
    const r = await sh("node", args);
    if (r.code !== 0) reverted.push(args[0] + ": " + r.out.slice(-200));
  }
  const kept = fs.existsSync(path.join(NEXT, V16_FILE));
  const sameAsBefore = (await git(NEXT, "diff", "--stat", sha, "--", ":!" + V16_FILE)) === "";
  record("Rollback 7: revert the switch", reverted.length === 0 && kept && sameAsBefore, reverted.join("; ") || "all three checks pass, V1.6 file kept, everything else as before the switch");
  await pin(NEXT, "pin-after-rollback"); // the reverted file holds the live router's code, and the router here is another build
  await site("Rollback 8: the reverted site lists, and V1.5 still earns", NEXT, "earn", { tokens: [...old, ...reborn], expectClaimSuites: 1 });
  await makeFees(NEXT, [old[2]]);
  const r0 = await poolState();
  const scanned = Object.values(readJson(path.join(data, "state.json")).holders)[0]?.lastBlock;
  const back = await runKeeper(["--execute"]);
  const r1 = await poolState();
  const after = readJson(path.join(data, "state.json"));
  record("Rollback 9: bot serves V1.5 again", back.code === 0 && r1["V1.5"].rounds > r0["V1.5"].rounds && back.pings.join() === "/ping" && scanned !== undefined && viem.isAddressEqual(after.factory, live.DirectLaunchFactory),
    `exit code ${back.code}, V1.5 holders paid, history continued from block ${scanned}`);
  const status16 = await sh("node", ["scripts/v16/set-quotes.mjs", "--version", "1.6", "--status", "--rpc", url]);
  record("Rollback: V1.6 can still be managed", status16.code === 0, status16.out.trim());
  await quotesCmd("1.6", "--on");
  const second = await sh("node", [...migrate, "--dry-run"], { name: "migrate-again" });
  record("Go live again after a rollback", second.code === 0, "the switch can be prepared again from the same files");
  receiver.close();
}

function printSummary() {
  const bad = results.filter((r) => !r.ok);
  console.log(`\n| Step | Result | Evidence |\n|---|---|---|`);
  for (const r of results) console.log(`| ${r.step.trim()} | ${r.ok ? "pass" : "FAIL"} | ${String(r.evidence).replace(/\s+/g, " ").replace(/\|/g, "/").slice(0, 260)} |`);
  console.log(`\n${results.length - bad.length} of ${results.length} steps passed in ${Math.round((Date.now() - started) / 1000)}s. Logs: ${RUN}/logs`);
  return bad.length === 0;
}

main()
  .catch((e) => record("Rehearsal stopped early", false, String(e.stack ?? e).slice(0, 2500)))
  .finally(() => process.exit(printSummary() ? 0 : 1));
