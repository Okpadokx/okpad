#!/usr/bin/env node
/**
 * Rehearsal of the Burn Map (docs/burn-map.md) on a local chain: real Uniswap V3, OKPad V1.6 and V1.5 at their real
 * addresses, the deploy script, the live check, tiles, and war chests with real ML-DSA-65 signatures.
 * Never contacts X Layer, and uses only anvil's public test keys.
 *
 *   (cd contracts && forge build)
 *   node scripts/rehearsal/burn-map.mjs [--work <folder>] [--port 8581] [--commit HEAD] [--keep]
 *
 * EMULATED: the ML-DSA-65 precompile. anvil has none, so MlDsa65.sol, a verifier written in Solidity, stands at its
 * address. It checks every signature for real, but it is not X Layer's code: only scripts/burn-map/check-verifier.mjs
 * against X Layer shows how that one answers and what it costs.
 *
 * --keep leaves the chain running with a few tiles taken and writes world.json, for burn-map-page.mjs.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ADDR, buildWorld, compileHelpers, loadViem, rpcClient, startAnvil, uniswapArtifacts } from "./chain.mjs";
import { VERIFIER } from "../burn-map/verifier-cases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const opt = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const WORK = path.resolve(opt("--work", "/tmp/okpad-rehearsal"));
const PORT = Number(opt("--port", "8581"));
const COMMIT = opt("--commit", "HEAD");
const RUN = path.join(WORK, "burn-map");
const DAY = 86_400;
const E = 10n ** 18n;
const MIN = 5n * 10n ** 15n;
const BURN = "0x000000000000000000000000000000000000dEaD";
// anvil's public test keys. They hold nothing on any real network.
const KEYS = {
  owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  creator: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  alice: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  bob: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  deployer: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
};
let failed = 0;
const record = (what, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ": " + detail : ""}`);
};
const children = new Set();
process.on("exit", () => children.forEach((child) => child.kill("SIGKILL")));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** Runs one of the repository's scripts as the wallet runner would, and keeps its output. */
function run(name, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/PRIVATE_KEY/.test(k)));
  return new Promise((resolve) => {
    const child = spawn("node", ["--no-warnings", ...args], { cwd: REPO, env: { ...clean, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      children.delete(child);
      fs.writeFileSync(path.join(RUN, name + ".log"), out);
      resolve({ code, out });
    });
  });
}

/** The chain behind a second address. `hide` makes it answer like a node that does not have the newest contracts yet. */
function slowNode(url) {
  const state = { hide: false, hidden: 0 };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      const answer = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
      const calls = [JSON.parse(body)].flat();
      for (const [i, row] of [answer].flat().entries()) {
        const whole = calls[i].method === "eth_getAccountInfo";
        const code = whole ? row.result?.code : calls[i].method === "eth_getCode" ? row.result : null;
        if (!state.hide || (code?.length ?? 0) < 1000 || state.known.has(code)) continue;
        if (whole) row.result.code = "0x";
        else row.result = "0x";
        state.hidden += 1;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(answer));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ state, url: `http://127.0.0.1:${server.address().port}`, close: () => (server.close(), server.closeAllConnections()) })));
}

async function main() {
  fs.rmSync(RUN, { recursive: true, force: true });
  fs.mkdirSync(RUN, { recursive: true });
  const cache = path.join(WORK, "cache");
  fs.mkdirSync(cache, { recursive: true });
  const viem = await loadViem(REPO);
  const json = (file) => JSON.parse(fs.readFileSync(path.join(REPO, file), "utf8"));
  const contract = (name) => json(`contracts/out/${name}.sol/${name}.json`);
  const v16 = json("deployments/xlayer-196-v1-6.json");
  const live = json("deployments/xlayer-196.json");
  const V16 = v16.contracts;
  const V15 = (live.previousV1_5 ?? live).contracts;
  const accounts = Object.fromEntries(Object.entries(KEYS).map(([k, key]) => [k, viem.privateKeyToAccount(key)]));

  // ---------- a local X Layer with both versions at their real addresses ----------
  const quotes = json("deployments/xlayer-196-quotes.json").quotes;
  const usdc = quotes.find((q) => q.symbol === "USDC");
  const { child, url } = await startAnvil({ port: PORT, genesisBlock: 80_000_000, timestamp: Math.floor(Date.now() / 1000) - 5 * DAY, log: path.join(RUN, "anvil.log") });
  children.add(child);
  const rpc = rpcClient(url);
  await rpc("evm_setBlockGasLimit", [viem.toHex(2_000_000_000)]); // room for the emulated precompile
  const helper = compileHelpers(path.join(HERE, "Helpers.sol"), cache);
  const world = await buildWorld({ viem, rpc, url, account: accounts.owner, quotes, artifact: uniswapArtifacts(path.join(cache, "uniswap")), helper, routes: [{ a: usdc.address, b: ADDR.wokb, usd: 3_000_000 }] });
  const { pub, send, placeAt } = world;
  const owner = accounts.owner.address;
  const old = (name) => ({ abi: contract(name).abi, bytecode: fs.readFileSync(path.join(REPO, `contracts/test/fixtures/v1_5/${name}.hex`), "utf8").trim() });
  const factoryAbi = contract("DirectLaunchFactory").abi;
  const routerAbi = contract("FeeRouter").abi;
  for (const [C, build, treasury] of [[V16, contract, v16.platformTreasury], [V15, old, live.platformTreasury]]) {
    await placeAt(C.FeeRouter, build("FeeRouter"), [owner, treasury, ADDR.wokb, ADDR.router, ADDR.v3Factory]);
    await placeAt(C.LpLocker, build("LpLocker"), [owner, ADDR.npm, ADDR.wokb, ADDR.router, C.FeeRouter]);
    await placeAt(C.LaunchpadTokenDeployer, build("LaunchpadTokenDeployer"), [owner]);
    await placeAt(C.DirectLaunchFactory, build("DirectLaunchFactory"), [owner, C.FeeRouter, C.LpLocker, ADDR.npm, ADDR.v3Factory, ADDR.router, ADDR.wokb, C.LaunchpadTokenDeployer]);
    await placeAt(C.TaxRouter, build("TaxRouter"), [C.DirectLaunchFactory, C.FeeRouter, ADDR.router, ADDR.wokb]);
    // Not used by the map. For V1.5 it is the V1.6 build, because the fixtures have no V1.5 one: the site only wants code here.
    await placeAt(C.HolderDividendFactory, contract("HolderDividendFactory"), [owner, C.FeeRouter, C.DirectLaunchFactory, C.LpLocker, ADDR.router, ADDR.npm, ADDR.v3Factory, ADDR.wokb]);
    await send(C.LaunchpadTokenDeployer, contract("LaunchpadTokenDeployer").abi, "setFactory", [C.DirectLaunchFactory]);
    await send(C.LpLocker, contract("LpLocker").abi, "setFactory", [C.DirectLaunchFactory]);
    await send(C.FeeRouter, routerAbi, "setWiring", [C.DirectLaunchFactory, C.LpLocker]);
    await send(C.FeeRouter, routerAbi, "setTaxRouter", [C.TaxRouter]);
    await send(C.DirectLaunchFactory, factoryAbi, "setQuote", [usdc.address, true, usdc.decimals, ...usdc.presetsWei.map(BigInt)]);
  }
  // The code here is compared with the hashes the site pinned from X Layer itself.
  const pins = Object.fromEntries([...fs.readFileSync(path.join(REPO, "web/lib/codeHashes.ts"), "utf8").matchAll(/"(0x[0-9a-f]{40})": "(0x[0-9a-f]{64})"/g)].map((m) => [m[1], m[2]]));
  const differs = [];
  for (const name of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "TaxRouter"]) {
    for (const [version, C] of [["V1.6", V16], ["V1.5", V15]]) {
      if (viem.keccak256(await pub.getCode({ address: C[name] })) !== pins[C[name].toLowerCase()]) differs.push(`${version} ${name}`);
    }
  }
  record("Local X Layer with V1.6 and V1.5 at their real addresses", differs.length === 0, differs.length ? "other code than live: " + differs.join(", ") : "factory, FeeRouter, LpLocker and TaxRouter code of both equals the hashes pinned from X Layer");

  // ---------- the deployment, as the wallet runner does it ----------
  const node = await slowNode(url);
  const outFile = path.join(RUN, "private/burn-map-deploy.json");
  /** Each block without much gas lowers the price here. This puts it back to the 0.02 gwei of X Layer. */
  const usualFee = () => rpc("anvil_setNextBlockBaseFeePerGas", [viem.toHex(20_000_000)]).then(() => rpc("evm_mine"));
  const deploy = async (name, args, rpcUrl = node.url) => (await usualFee(), run(name, ["scripts/burn-map/deploy-burn-map.mjs", "--commit", COMMIT, "--rpc", rpcUrl, "--out", outFile, ...args], { XLAYER_DEPLOYER_PRIVATE_KEY: KEYS.deployer }));
  const sent = () => pub.getTransactionCount({ address: accounts.deployer.address });
  const none = await deploy("deploy-no-precompile", ["--broadcast"]);
  record("Deploy refused while the precompile is missing", none.code === 1 && /nothing was deployed/.test(none.out) && (await sent()) === 0);
  await rpc("anvil_setCode", [VERIFIER, compileHelpers(path.join(HERE, "MlDsa65.sol"), path.join(cache, "ml-dsa"), { viaIR: true })("RehearsalMlDsa65").deployedBytecode.object]);
  console.log("      EMULATED from here on: the ML-DSA-65 precompile, by a verifier contract at its address (MlDsa65.sol)");
  const asked = await run("check-verifier", ["scripts/burn-map/check-verifier.mjs", "--rpc", url]);
  record("Emulated precompile accepts and refuses the ten test signatures correctly", asked.code === 0, asked.code ? asked.out : "");
  const simulated = await deploy("deploy-simulate", []);
  record("Simulation sends nothing and writes nothing", simulated.code === 0 && (await sent()) === 0 && !fs.existsSync(outFile), simulated.code ? simulated.out.slice(-600) : "");
  // The node confirms the transactions but does not show the new code yet.
  node.state.known = new Set(await Promise.all([...Object.values(V16), ...Object.values(V15), ...Object.values(ADDR), VERIFIER].map((address) => pub.getCode({ address }).then((c) => c ?? "0x"))));
  node.state.hide = true;
  const behind = await deploy("deploy-broadcast", ["--broadcast"]);
  record("Broadcast on a node that is behind: both contracts sent, no output file yet", behind.code === 1 && (await sent()) === 2 && node.state.hidden > 0 && /Do not deploy again/.test(behind.out) && !fs.existsSync(outFile), behind.out.trim().split("\n").pop());
  node.state.hide = false;
  await usualFee();
  const capped = await run("deploy-cap", ["scripts/burn-map/deploy-burn-map.mjs", "--commit", COMMIT, "--rpc", url, "--out", path.join(RUN, "private/capped.json"), "--broadcast", "--max-spend-okb", "0.00001"], { XLAYER_DEPLOYER_PRIVATE_KEY: KEYS.deployer });
  record("A deployment that could cost more than its limit is not sent", capped.code === 1 && /could cost more than --max-spend-okb; nothing was sent/.test(capped.out) && (await sent()) === 2);
  const twice = await deploy("deploy-again", ["--broadcast"]);
  record("Another broadcast is refused", twice.code === 1 && /earlier broadcast did not finish/.test(twice.out) && (await sent()) === 2);
  const finished = await deploy("deploy-finish", ["--finish"]);
  record("--finish checks the code against the source and writes the file, sending nothing", finished.code === 0 && /VerifyBurnMap passed/.test(finished.out) && (await sent()) === 2 && fs.existsSync(outFile), finished.code ? finished.out.slice(-600) : "");
  if (!fs.existsSync(outFile)) throw new Error("no deployment to go on with");
  const third = await deploy("deploy-after", ["--broadcast"]);
  record("A finished deployment is never repeated", third.code === 1 && /Refusing to run twice/.test(third.out) && (await sent()) === 2);
  await usualFee();
  const straight = await run("deploy-straight", ["scripts/burn-map/deploy-burn-map.mjs", "--commit", COMMIT, "--rpc", url, "--out", path.join(RUN, "private/second.json"), "--broadcast"], { XLAYER_DEPLOYER_PRIVATE_KEY: KEYS.deployer });
  record("A broadcast on a normal node finishes in one go", straight.code === 0 && /Deployed and checked/.test(straight.out), straight.code ? straight.out.slice(-600) : "");
  const leaks = fs.readdirSync(RUN, { recursive: true }).filter((f) => fs.statSync(path.join(RUN, f)).isFile() && fs.readFileSync(path.join(RUN, f), "utf8").includes(KEYS.deployer.slice(2)));
  record("The deployer key is in no output and no file", leaks.length === 0, leaks.join(", "));
  const deployment = JSON.parse(fs.readFileSync(outFile, "utf8"));
  const [map, command] = [deployment.contracts.BurnMap, deployment.contracts.BurnMapCommand];
  const deployGas = Object.values(deployment.deployments).map((d) => d.gasUsed);
  record("Contracts deployed", true, `${/expected about.*OKB/.exec(behind.out)?.[0]}; BurnMap ${map} (${deployGas[0]} gas), BurnMapCommand ${command} (${deployGas[1]} gas)`);

  // ---------- the read-only live check ----------
  const second = url.replace("127.0.0.1", "localhost");
  const report = path.join(RUN, "live-check.json");
  const liveCheck = (name, args = [], env = {}) => run(name, ["scripts/burn-map/live-check.mjs", "--rpc", url, "--rpc", second, "--out", report, ...args], env);
  const good = await liveCheck("live-check", ["--deployment", outFile]);
  record("Live check passes", good.code === 0 && JSON.parse(fs.readFileSync(report, "utf8")).passed, good.out.trim().split("\n").pop());
  const verifierCode = await pub.getCode({ address: VERIFIER });
  for (const [what, address, code] of [
    ["one changed byte in BurnMap", map, (c) => c.slice(0, 402) + (c.slice(402, 404) === "00" ? "01" : "00") + c.slice(404)],
    ["a verifier that accepts everything", VERIFIER, () => "0x600160005260206000f3"],
    ["no verifier", VERIFIER, () => "0x"],
  ]) {
    const before = await pub.getCode({ address });
    await rpc("anvil_setCode", [address, code(before)]);
    const r = await liveCheck("live-check-bad", ["--deployment", outFile]);
    await rpc("anvil_setCode", [address, before]);
    record(`Live check fails with ${what}`, r.code === 1 && !JSON.parse(fs.readFileSync(report, "utf8")).passed);
  }

  // ---------- coins ----------
  const mapAbi = contract("BurnMap").abi;
  const commandAbi = [...contract("BurnMapCommand").abi, ...mapAbi.filter((x) => x.type === "error")];
  const wallets = Object.fromEntries(Object.entries(accounts).map(([k, account]) => [k, viem.createWalletClient({ account, transport: viem.http(url) })]));
  const now = async () => (await pub.getBlock()).timestamp;
  const act = async (who, address, abi, functionName, args, value = 0n, gas) => {
    const hash = await wallets[who].writeContract({ address, abi, functionName, args, value, gas, chain: null });
    return pub.waitForTransactionReceipt({ hash });
  };
  const sure = async (...call) => {
    const receipt = await act(...call);
    if (receipt.status !== "success") throw new Error(call[3] + " reverted");
    return receipt;
  };
  /** The name of the error a call ends with, or "" if it would work. */
  const errorOf = (who, address, abi, functionName, args, value = 0n) =>
    pub.simulateContract({ account: accounts[who], address, abi, functionName, args, value }).then(
      () => "",
      (error) => {
        const at = error.walk((e) => e.name === "ContractFunctionRevertedError");
        return at?.data?.errorName ?? at?.reason ?? error.shortMessage;
      },
    );
  const picture = (color, letter) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/><text x="5" y="7" font-size="6" text-anchor="middle">${letter}</text></svg>`);
  const launch = async (C, name, symbol, { tax = 0, quote = ADDR.wokb, image = "" } = {}) => {
    const receipt = await sure("creator", C.DirectLaunchFactory, factoryAbi, "launchQuoted", [name, symbol, JSON.stringify({ description: name, image }), viem.zeroAddress, 0, viem.keccak256(viem.toHex(symbol)), 0n, quote, tax, 0n], 10n ** 16n);
    return viem.parseEventLogs({ abi: factoryAbi, eventName: "TokenLaunched", logs: receipt.logs })[0].args.token;
  };
  const coins = {
    plain16: await launch(V16, "Harbour Cat", "HCAT"),
    taxed16: await launch(V16, "Night Tram", "TRAM", { tax: 500 }),
    plain15: await launch(V15, "Paper Fox", "PFOX", { image: "https://raw.githubusercontent.com/okpad-rehearsal/fox.png" }),
    taxed15: await launch(V15, "Slow Snail", "SNAIL", { tax: 300, image: picture("teal", "S") }),
    dollar: await launch(V16, "Dollar coin", "DOLL", { quote: usdc.address }),
  };
  const read = (functionName, args = [], more = {}) => pub.readContract({ address: map, abi: mapAbi, functionName, args, ...more });
  const balance = (token, who) => pub.readContract({ address: token, abi: world.tokenAbi, functionName: "balanceOf", args: [who] });
  const supported = await Promise.all(Object.values(coins).map((coin) => read("supported", [coin])));
  record("Coins of both versions with and without tax are accepted, a USDC pair is not", supported.join() === "true,true,true,true,false" && (await errorOf("alice", map, mapAbi, "take", [0, coins.dollar, MIN, 1n, 2n ** 40n], MIN)) === "UnsupportedPair");

  // ---------- tiles ----------
  let gasOf = {};
  const take = async (who, tile, coin, value, label) => {
    const price = await read("priceOf", [tile]);
    const [dead, okb, stats] = [await balance(coin, BURN), await pub.getBalance({ address: accounts[who].address }), (await read("statsOfMany", [[coin]]))[0]];
    const quote = (await pub.simulateContract({ account: accounts[who], address: map, abi: mapAbi, functionName: "take", args: [tile, coin, price, 1n, 2n ** 40n], value })).result;
    const receipt = await sure(who, map, mapAbi, "take", [tile, coin, price, (quote * 98n) / 100n, 2n ** 40n], value);
    const event = viem.parseEventLogs({ abi: mapAbi, eventName: "TileTaken", logs: receipt.logs })[0].args;
    const row = (await read("tiles", [tile, 1]))[0];
    const after = (await read("statsOfMany", [[coin]]))[0];
    const spent = okb - (await pub.getBalance({ address: accounts[who].address })) - receipt.gasUsed * receipt.effectiveGasPrice;
    const ok =
      event.burned === quote && (await balance(coin, BURN)) - dead === quote && spent === value && same(row.coin, coin) && same(row.by, accounts[who].address) && row.paid === value &&
      row.takenAt === (await now()) && after.captures === stats.captures + 1 && after.okbSpent === stats.okbSpent + value && after.burned === stats.burned + quote && (await read("priceOf", [tile])) === (value * 125n) / 100n &&
      (await pub.getBalance({ address: map })) === 0n && (await balance(ADDR.wokb, map)) === 0n && (await balance(coin, map)) === 0n && (await pub.getBalance({ address: ADDR.router })) === 0n && (await balance(ADDR.wokb, ADDR.router)) === 0n;
    record(label, ok, `${viem.formatEther(value)} OKB burned ${Math.round(Number(quote / E)).toLocaleString("en-US")} coins, ${receipt.gasUsed} gas`);
    gasOf[label] = receipt.gasUsed;
    return { event, receipt };
  };
  await take("alice", 44, coins.plain16, MIN, "Free tile, V1.6 coin");
  await take("bob", 55, coins.plain15, MIN, "Free tile, V1.5 coin");
  const feeBefore = await pub.getBalance({ address: V16.FeeRouter });
  await take("alice", 45, coins.taxed16, E / 10n, "Free tile, V1.6 coin with 5% tax, overpaid");
  record("The tax reached the coin's normal fee split", (await pub.getBalance({ address: V16.FeeRouter })) + (await pub.getBalance({ address: v16.platformTreasury })) - feeBefore > 0n);
  await take("bob", 54, coins.taxed15, MIN, "Free tile, V1.5 coin with 3% tax");

  const price = await read("priceOf", [44]);
  const stale = await errorOf("bob", map, mapAbi, "take", [44, coins.plain15, MIN, 1n, 2n ** 40n], price);
  const cheap = await errorOf("bob", map, mapAbi, "take", [44, coins.plain15, price, 1n, 2n ** 40n], MIN);
  record("A taken tile costs more: the old price is refused", stale === "PriceMoved" && cheap === "PriceTooLow", `${stale}, ${cheap}`);
  const lost = await take("bob", 44, coins.plain15, price, "Retaken for another coin at the higher price");
  const losers = (await read("statsOfMany", [[coins.plain16]]))[0];
  record("The coin that lost the tile is named and counted down", same(lost.event.previousCoin, coins.plain16) && losers.tiles === 0 && losers.captures === 1);
  const refusals = [
    await errorOf("alice", map, mapAbi, "take", [100, coins.plain16, E, 1n, 2n ** 40n], E),
    await errorOf("alice", map, mapAbi, "take", [1, ADDR.wokb, E, 1n, 2n ** 40n], MIN),
    await errorOf("alice", map, mapAbi, "take", [1, coins.plain16, E, 1n, 1n], MIN),
    await errorOf("alice", map, mapAbi, "take", [1, coins.plain16, E, 2n ** 200n, 2n ** 40n], MIN),
  ].join();
  record("Bad tile, foreign coin, late and unlucky takes are refused", refusals === "UnknownTile,UnknownCoin,Expired,TooFewCoins", refusals);

  const paid = E / 10n;
  const [row45] = await read("tiles", [45, 1]);
  const falls = [];
  for (const wait of [DAY / 4, DAY / 4, DAY / 2]) {
    await rpc("evm_increaseTime", [wait]);
    await rpc("evm_mine");
    const gone = (await now()) - row45.takenAt;
    const start = (paid * 125n) / 100n;
    const want = gone >= 86_400n ? MIN : start - ((start - MIN) * gone) / 86_400n;
    falls.push([await read("priceOf", [45]), want]);
  }
  record("The price falls in a straight line to the minimum", falls.every(([got, want]) => got === want) && falls[2][0] === MIN, falls.map(([got]) => viem.formatEther(got)).join(", ") + " OKB after 6, 12 and 24 hours");

  // ---------- reading the map ----------
  const [whole, part, last] = [await read("tiles", [0, 100]), await read("tiles", [40, 20]), await read("tiles", [99, 1])];
  const partOk = whole.length === 100 && part.length === 20 && last.length === 1 && viem.stringify(part) === viem.stringify(whole.slice(40, 60)) && whole.filter((t) => t.takenAt > 0n).length === 4;
  record("Whole map and part of it read the same", partOk && (await errorOf("alice", map, mapAbi, "tiles", [99, 2])) === "UnknownTile");
  const snapshot = await rpc("evm_snapshot");
  for (let tile = 0; tile < 100; tile++) await sure("alice", map, mapAbi, "take", [tile, tile % 2 ? coins.plain16 : coins.plain15, E, 1n, 2n ** 40n], MIN);
  const full = await read("tiles", [0, 100]);
  const totals = await read("statsOfMany", [[coins.plain16, coins.plain15, coins.taxed16]]);
  record("All 100 tiles taken and read in one call", full.every((t) => t.takenAt > 0n) && totals.map((t) => t.tiles).join() === "50,50,0", `${await pub.estimateContractGas({ address: map, abi: mapAbi, functionName: "tiles", args: [0, 100] })} gas with the base cost`);
  await rpc("evm_revert", [snapshot]);

  // ---------- war chests: real ML-DSA-65 signatures made by the site's own code ----------
  register(pathToFileURL(path.join(REPO, "web/scripts/ts-ext-loader.mjs")).href);
  const { createKey, signOrder, verifyOrder } = await import(pathToFileURL(path.join(REPO, "web/lib/commanderKey.ts")).href);
  const [key, thief] = [createKey(), createKey()];
  const chest = (id) => pub.readContract({ address: command, abi: commandAbi, functionName: "chest", args: [id] });
  await sure("alice", command, commandAbi, "open", [coins.plain16, key.publicKey, E / 10n], E / 4n);
  await sure("alice", command, commandAbi, "open", [coins.plain15, key.publicKey, E / 10n], E / 4n);
  await sure("bob", command, commandAbi, "fund", [1n], E / 4n);
  const opened = await chest(1n);
  record("Chest opened by one wallet and funded by another", opened.balance === E / 2n && same(opened.opener, accounts.alice.address) && opened.keyHash === key.keyHash);
  const GAS = 200_000_000n; // the emulated check alone takes about 51 million; the real precompile's base price is 9,000
  const order = async (change = {}, signer = key) => {
    const c = await chest(change.chest ?? 1n);
    return signOrder(signer.code, change.contract ?? command, { chest: 1n, tile: 12, spend: MIN * 2n, minCoinsOut: 1n, nonce: c.nonce, deadline: (await now()) + 3_600n, ...change });
  };
  const argsOf = (o) => [o.chest, o.tile, o.spend, o.minCoinsOut, o.deadline, o.publicKey, o.signature];
  const first = await order();
  const hash = await pub.readContract({ address: command, abi: commandAbi, functionName: "orderHash", args: [first.chest, first.tile, first.spend, first.minCoinsOut, first.nonce, first.deadline] });
  const { orderHash } = await import(pathToFileURL(path.join(REPO, "web/lib/warChest.ts")).href);
  record("The site signs the same 32 bytes the contract checks", hash === orderHash(command, first) && verifyOrder(first));

  const flip = (hex, at) => hex.slice(0, at) + ((parseInt(hex[at], 16) ^ 1).toString(16)) + hex.slice(at + 1);
  const bad = [
    ["another key's signature with its own key", await order({}, thief), "WrongKey"],
    ["another key's signature with the commander's key", { ...(await order({}, thief)), publicKey: key.publicKey }, "BadSignature"],
    ["one flipped bit at the start", { ...first, signature: flip(first.signature, 2) }, "BadSignature"],
    ["one flipped bit in the middle", { ...first, signature: flip(first.signature, 3_000) }, "BadSignature"],
    ["one flipped bit at the end", { ...first, signature: flip(first.signature, first.signature.length - 1) }, "BadSignature"],
    ["another tile than signed", { ...first, tile: 13 }, "BadSignature"],
    ["more OKB than signed", { ...first, spend: MIN * 3n }, "BadSignature"],
    ["a lower minimum than signed", { ...first, minCoinsOut: 0n }, "BadSignature"],
    ["a later deadline than signed", { ...first, deadline: first.deadline + 1n }, "BadSignature"],
    ["an order for the other chest", { ...first, chest: 2n }, "BadSignature"],
    ["an order for another contract", await order({ contract: map }), "BadSignature"],
    ["a later nonce", await order({ nonce: 1n }), "BadSignature"],
    ["a cut signature", { ...first, signature: first.signature.slice(0, -2) }, "BadSignatureLength"],
    ["more than the limit per order", await order({ spend: E / 5n }), "AboveSpendLimit"],
    ["an expired order", await order({ deadline: (await now()) - 1n }), "OrderExpired"],
    ["less than the tile costs", await order({ spend: MIN - 1n }), "PriceMoved"],
    ["more coins than the pool gives", await order({ minCoinsOut: 10n ** 30n }), "TooFewCoins"],
  ];
  const wrong = [];
  const chestBefore = viem.stringify(await chest(1n));
  for (const [what, o, want] of bad) {
    const got = await errorOf("bob", command, commandAbi, "execute", argsOf(o));
    const receipt = await act("bob", command, commandAbi, "execute", argsOf(o), 0n, GAS); // and really sent
    if (got !== want || receipt.status !== "reverted") wrong.push(`${what}: ${got || "went through"}, expected ${want}`);
  }
  record(`${bad.length} bad orders refused, also as real transactions`, wrong.length === 0 && viem.stringify(await chest(1n)) === chestBefore, wrong.join("; "));

  const deadBefore = await balance(coins.plain16, BURN);
  const ran = await act("bob", command, commandAbi, "execute", argsOf(first), 0n, GAS);
  const done = ran.status === "success" && viem.parseEventLogs({ abi: commandAbi, eventName: "OrderExecuted", logs: ran.logs })[0].args;
  const tile12 = (await read("tiles", [12, 1]))[0];
  const afterOrder = await chest(1n);
  record("A signed order, submitted by a stranger, takes the tile", done && done.burned === (await balance(coins.plain16, BURN)) - deadBefore && same(tile12.coin, coins.plain16) && same(tile12.by, command) && afterOrder.nonce === 1n && afterOrder.balance === E / 2n - MIN * 2n, `${ran.gasUsed} gas, of which about 51 million is the emulation`);
  record("The same order can't run twice", (await errorOf("bob", command, commandAbi, "execute", argsOf(first))) === "BadSignature");

  const waiting = await order({ tile: 14 });
  record("Only the opener withdraws and changes the commander", (await errorOf("bob", command, commandAbi, "withdraw", [1n, 1n])) === "OnlyOpener" && (await errorOf("bob", command, commandAbi, "setCommander", [1n, thief.publicKey, E])) === "OnlyOpener");
  const next = createKey();
  await sure("alice", command, commandAbi, "setCommander", [1n, next.publicKey, E / 20n]);
  const byNew = await act("bob", command, commandAbi, "execute", argsOf(await order({ tile: 14 }, next)), 0n, GAS);
  record("After a new commander the old key's order is dead and the new key works", (await errorOf("bob", command, commandAbi, "execute", argsOf(waiting))) === "WrongKey" && byNew.status === "success");
  await rpc("anvil_setCode", [VERIFIER, "0x"]);
  const without = await errorOf("bob", command, commandAbi, "execute", argsOf(await order({ tile: 15 }, next)));
  const left = (await chest(1n)).balance;
  const okbBefore = await pub.getBalance({ address: accounts.alice.address });
  const out = await sure("alice", command, commandAbi, "withdraw", [1n, left]);
  const got = (await pub.getBalance({ address: accounts.alice.address })) - okbBefore + out.gasUsed * out.effectiveGasPrice;
  await rpc("anvil_setCode", [VERIFIER, verifierCode]);
  record("Without a precompile no order runs, and the opener still withdraws everything", without === "BadSignature" && got === left && (await chest(1n)).balance === 0n && (await pub.getBalance({ address: command })) === (await chest(2n)).balance, `${viem.formatEther(left)} OKB back`);

  // ---------- the live check's own small take ----------
  const takeEnv = { BURN_MAP_TAKE_PRIVATE_KEY: KEYS.bob };
  const small = ["--deployment", outFile, "--take-tile", "77", "--coin", coins.plain15, "--max-spend-okb"];
  const over = await liveCheck("live-take-low-cap", [...small, "0.005"], takeEnv);
  const huge = await liveCheck("live-take-high-cap", [...small, "1"], takeEnv);
  record("The live take keeps to its cap", over.code === 2 && huge.code === 2 && (await read("tiles", [77, 1]))[0].takenAt === 0n);
  const taken = await liveCheck("live-take", [...small, "0.006"], takeEnv);
  const saved = fs.readFileSync(report, "utf8");
  record("The live take works and its report holds no key", taken.code === 0 && same((await read("tiles", [77, 1]))[0].coin, coins.plain15) && !saved.includes(KEYS.bob.slice(2)) && !saved.includes(RUN), taken.code ? taken.out.slice(-600) : `${JSON.parse(saved).take.networkFeeOkb} OKB network fee at this chain's gas price`);

  fs.writeFileSync(path.join(RUN, "gas.json"), viem.stringify({ deployGas, ...gasOf }, null, 2));
  console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed. The ML-DSA-65 precompile was emulated.");
  node.close();
  if (process.argv.includes("--keep")) {
    // The page works with the real clock, so the chain catches up with it.
    await rpc("evm_setNextBlockTimestamp", [Math.floor(Date.now() / 1000)]);
    await rpc("evm_mine");
    fs.writeFileSync(path.join(RUN, "world.json"), JSON.stringify({ url, map, command, coins, keys: KEYS, v15: V15, v16: V16 }, null, 2));
    console.log(`Chain kept at ${url}. Stop with ctrl-c.`);
    return;
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error.shortMessage ? error.shortMessage + " " + (error.functionName ?? "") : error);
  process.exit(1);
});
