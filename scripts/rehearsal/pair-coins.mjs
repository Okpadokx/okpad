#!/usr/bin/env node
/**
 * Rehearsal of listing an OKPad coin as a pair (docs/pair-coins.md) on a local chain: real Uniswap V3, the V1.6 contracts
 * at their real addresses, the owner's tool, and the site's own code for launching, trading, collecting and claiming.
 * Never contacts X Layer, never pushes, and works in its own copy: the checkout it is started from is only read.
 *
 *   (cd contracts && forge build)
 *   node scripts/rehearsal/pair-coins.mjs [--work <folder>] [--port 8571] [--base USDG] [--keep]
 *
 * --keep leaves the chain running after the launch, for looking at the site against it.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ADDR, buildWorld, compileHelpers, loadViem, rpcClient, startAnvil, uniswapArtifacts } from "./chain.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const opt = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const WORK = path.resolve(opt("--work", "/tmp/okpad-rehearsal"));
const PORT = Number(opt("--port", "8571"));
const BASE = opt("--base", "OKB");
const RUN = path.join(WORK, "pair-coins");
const COPY = path.join(RUN, "repo");
const DAY = 86_400;
// anvil's public test keys. They hold nothing on any real network.
const KEYS = {
  owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  creator: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  trader: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  kitCreator: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
};
let failed = 0;
const record = (what, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ": " + detail : ""}`);
};
const children = new Set();
process.on("exit", () => children.forEach((child) => child.kill("SIGKILL")));

function run(cmd, args, env = {}) {
  const { XLAYER_DEPLOYER_PRIVATE_KEY: _never, ...clean } = process.env;
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: COPY, env: { ...clean, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

async function main() {
  fs.rmSync(RUN, { recursive: true, force: true });
  fs.mkdirSync(COPY, { recursive: true });
  for (const dir of ["web/lib", "web/scripts", "sdk/src", "scripts", "deployments"]) fs.cpSync(path.join(REPO, dir), path.join(COPY, dir), { recursive: true });
  for (const file of ["web/package.json", "web/tsconfig.json"]) fs.copyFileSync(path.join(REPO, file), path.join(COPY, file));
  fs.symlinkSync(fs.realpathSync(path.join(REPO, "web/node_modules")), path.join(COPY, "web/node_modules"));

  const viem = await loadViem(REPO);
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196-v1-6.json"), "utf8"));
  const C = manifest.contracts;
  const quotes = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196-quotes.json"), "utf8")).quotes;
  const stables = quotes.filter((q) => q.kind === "usdc");
  const contract = (name) => JSON.parse(fs.readFileSync(path.join(REPO, `contracts/out/${name}.sol/${name}.json`), "utf8"));
  const accounts = Object.fromEntries(Object.entries(KEYS).map(([k, key]) => [k, viem.privateKeyToAccount(key)]));

  // ---------- a local X Layer with V1.6 at its real addresses ----------
  const cache = path.join(WORK, "cache");
  fs.mkdirSync(cache, { recursive: true });
  const { child, url } = await startAnvil({ port: PORT, genesisBlock: 80_000_000, timestamp: Math.floor(Date.now() / 1000) - 12 * DAY, log: path.join(RUN, "anvil.log") });
  children.add(child);
  const rpc = rpcClient(url);
  const world = await buildWorld({
    viem, rpc, url, account: accounts.owner, quotes, artifact: uniswapArtifacts(path.join(cache, "uniswap")), helper: compileHelpers(path.join(HERE, "Helpers.sol"), cache),
    routes: stables.map((q) => ({ a: q.address, b: ADDR.wokb, usd: 3_000_000 })),
  });
  const { pub, send, placeAt } = world;
  const passTime = async (seconds) => {
    await rpc("evm_increaseTime", [seconds]);
    await rpc("evm_mine");
  };
  const owner = accounts.owner.address;
  await placeAt(C.FeeRouter, contract("FeeRouter"), [owner, manifest.platformTreasury, ADDR.wokb, ADDR.router, ADDR.v3Factory]);
  await placeAt(C.LpLocker, contract("LpLocker"), [owner, ADDR.npm, ADDR.wokb, ADDR.router, C.FeeRouter]);
  await placeAt(C.LaunchpadTokenDeployer, contract("LaunchpadTokenDeployer"), [owner]);
  await placeAt(C.DirectLaunchFactory, contract("DirectLaunchFactory"), [owner, C.FeeRouter, C.LpLocker, ADDR.npm, ADDR.v3Factory, ADDR.router, ADDR.wokb, C.LaunchpadTokenDeployer]);
  await placeAt(C.TaxRouter, contract("TaxRouter"), [C.DirectLaunchFactory, C.FeeRouter, ADDR.router, ADDR.wokb]);
  await placeAt(C.HolderDividendFactory, contract("HolderDividendFactory"), [owner, C.FeeRouter, C.DirectLaunchFactory, C.LpLocker, ADDR.router, ADDR.npm, ADDR.v3Factory, ADDR.wokb]);
  const [factoryAbi, routerAbi] = [contract("DirectLaunchFactory").abi, contract("FeeRouter").abi];
  await send(C.LaunchpadTokenDeployer, contract("LaunchpadTokenDeployer").abi, "setFactory", [C.DirectLaunchFactory]);
  await send(C.LpLocker, contract("LpLocker").abi, "setFactory", [C.DirectLaunchFactory]);
  await send(C.FeeRouter, routerAbi, "setWiring", [C.DirectLaunchFactory, C.LpLocker]);
  await send(C.FeeRouter, routerAbi, "setTaxRouter", [C.TaxRouter]);
  await send(C.HolderDividendFactory, contract("HolderDividendFactory").abi, "setTaxRouter", [C.TaxRouter]);
  await send(C.DirectLaunchFactory, factoryAbi, "setDividendFactory", [C.HolderDividendFactory]);
  for (const q of stables) {
    await send(C.DirectLaunchFactory, factoryAbi, "setQuote", [q.address, true, q.decimals, ...q.presetsWei.map(BigInt)]);
    await send(C.FeeRouter, routerAbi, "setQuoteConversionRoute", [q.address, 500, viem.zeroAddress, 0, 50, 5_000_000n, 2_500_000_000n]);
  }
  await send(C.FeeRouter, routerAbi, "lockQuoteConversionRoutes");
  record("Local X Layer", true, "real Uniswap V3 bytecode, V1.6 at its real addresses, routes locked");

  // ---------- the coin that will become a pair ----------
  const as = async (who, address, abi, functionName, args, value = 0n) => {
    const hash = await viem.createWalletClient({ account: accounts[who], transport: viem.http(url) }).writeContract({ address, abi, functionName, args, value, chain: null });
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(functionName + " reverted");
    return receipt;
  };
  const launch = async (who, name, symbol, quote, metadata = {}) => {
    const receipt = await as(who, C.DirectLaunchFactory, factoryAbi, "launchQuoted", [name, symbol, JSON.stringify(metadata), viem.zeroAddress, 0, viem.keccak256(viem.toHex(symbol)), 0n, quote, 0, 0n], 10n ** 16n);
    return viem.parseEventLogs({ abi: factoryAbi, eventName: "TokenLaunched", logs: receipt.logs })[0].args.token;
  };
  const main = await launch("owner", "Main coin", "MAIN", ADDR.wokb);
  await send(C.FeeRouter, routerAbi, "setAndLockMainToken", [main]);
  const base = BASE === "OKB" ? { address: ADDR.wokb, decimals: 18 } : stables.find((q) => q.symbol === BASE);
  const cat = await launch("creator", "Moon Cat", "MCAT", base.address, { description: "A cat on the moon." });
  const depth = world.units(base.address, 24_000);
  if (BASE === "OKB") await as("trader", ADDR.wokb, world.tokenAbi, "deposit", [], depth);
  else await send(base.address, world.tokenAbi, "mint", [accounts.trader.address, depth]);
  await as("trader", base.address, world.tokenAbi, "approve", [ADDR.router, depth]);
  await as("trader", ADDR.router, world.routerAbi, "exactInputSingle", [{ tokenIn: base.address, tokenOut: cat, fee: 10_000, recipient: accounts.trader.address, amountIn: depth, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }]);

  // ---------- the owner's tool, with a stand-in for okpad.family ----------
  const site = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url.startsWith("/api/moderation") ? { hidden: [] } : { tokens: [{ address: cat, name: "Moon Cat", symbol: "MCAT", createdAt: "1", launchIndex: 1 }] }));
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const tool = (args, key) => run("node", ["--no-warnings", "scripts/v16/pair-coin.mjs", ...args, "--rpc", url, "--site", `http://127.0.0.1:${site.address().port}`], key ? { XLAYER_DEPLOYER_PRIVATE_KEY: key } : {});
  const execute = (...args) => tool([cat, ...args, "--execute", "--approve", "MCAT"], KEYS.owner);

  await passTime(2 * DAY);
  const young = await execute("--list");
  record("Refused while the coin is two days old", young.code === 1 && /FAIL {2}Launched at least 7 days ago/.test(young.out) && !/FAIL.*(depth|locked|18 dec|V1\.6)/.test(young.out));
  await passTime(6 * DAY);
  const checked = await tool([cat]);
  fs.writeFileSync(path.join(RUN, "check.txt"), checked.out);
  record("All rules pass after eight days", checked.code === 0 && /All 11 rules pass/.test(checked.out), checked.out.split("\n").find((l) => l.includes("locked position"))?.trim());
  const listed = await execute("--list");
  record("Turned on, route proposed", listed.code === 0 && /New launches: on/.test(listed.out) && /proposed, can be turned on in 48/.test(listed.out), listed.code ? listed.out.slice(-400) : "");
  const wrote = await tool([cat, "--write-list"]);
  record("Written to the site's and the SDK's list", wrote.code === 0 && ["web/lib/pairCoins.ts", "sdk/src/pairCoins.ts"].every((f) => fs.readFileSync(path.join(COPY, f), "utf8").includes(cat)), wrote.code ? wrote.out : "");

  // ---------- the site's own code ----------
  const siteCode = async (phase, more = {}) => {
    const file = path.join(RUN, phase + ".json");
    fs.writeFileSync(file, JSON.stringify({ repo: COPY, url, phase, cat, base: BASE, contracts: C, keys: KEYS, block: 80_000_000, ...more }));
    const out = await run("node", ["--no-warnings", path.join(HERE, "pair-coins-site.mjs"), file], {});
    process.stdout.write(out.out);
    if (out.code !== 0) failed += 1;
    return JSON.parse(fs.readFileSync(file, "utf8")).result ?? {};
  };
  const { kit } = await siteCode("trade");
  if (process.argv.includes("--keep")) {
    fs.writeFileSync(path.join(RUN, "world.json"), JSON.stringify({ url, cat, kit, main, contracts: C, row: fs.readFileSync(path.join(COPY, "web/lib/pairCoins.ts"), "utf8") }, null, 2));
    console.log(`Chain kept at ${url}. Coins: ${cat} (pair), ${kit} (new). Stop with ctrl-c.`);
    children.clear();
    return new Promise(() => {});
  }

  // ---------- 48 hours later, and delisting ----------
  const early = await execute("--finish-route");
  record("The route can't be turned on early", early.code === 1 && /48 hours are not over/.test(early.out));
  await passTime(2 * DAY + 60);
  const finished = await execute("--finish-route");
  record("Buyback route on after 48 hours", finished.code === 0 && /Buyback route: on/.test(finished.out), finished.code ? finished.out.slice(-400) : "");
  // Enough trading for the buyback share to pass the route's 5 dollar minimum.
  const trades = 10_000_000n * 10n ** 18n;
  await as("trader", cat, world.tokenAbi, "approve", [ADDR.router, trades * 3n]);
  for (let i = 0; i < 3; i++) await as("trader", ADDR.router, world.routerAbi, "exactInputSingle", [{ tokenIn: cat, tokenOut: kit, fee: 10_000, recipient: accounts.trader.address, amountIn: trades, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }]);
  await as("trader", C.LpLocker, contract("LpLocker").abi, "collectFeesForToken", [kit]);
  const before = await pub.readContract({ address: C.FeeRouter, abi: routerAbi, functionName: "pendingBuybackOKB" });
  const waiting = await pub.readContract({ address: C.FeeRouter, abi: routerAbi, functionName: "pendingBuybackQuote", args: [cat] });
  await as("trader", C.FeeRouter, routerAbi, "convertQuoteToBuyback", [cat]);
  const added = (await pub.readContract({ address: C.FeeRouter, abi: routerAbi, functionName: "pendingBuybackOKB" })) - before;
  const left = await pub.readContract({ address: C.FeeRouter, abi: routerAbi, functionName: "pendingBuybackQuote", args: [cat] });
  record("The buyback share turned into OKB", added > 0n && left < waiting, `${viem.formatEther(waiting - left)} MCAT became ${viem.formatEther(added)} OKB`);
  const off = await execute("--off");
  record("Turned off", off.code === 0 && /New launches: off/.test(off.out), off.code ? off.out.slice(-400) : "");
  await siteCode("delisted", { kit });
  site.close();
  console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error.shortMessage ? error.shortMessage + " " + (error.functionName ?? "") : error);
  process.exit(1);
});
