#!/usr/bin/env node
/**
 * Checks a deployed BurnMap and BurnMapCommand from two RPCs. Reads only, needs no key, and anyone can run it.
 *
 *   git submodule update --init contracts/lib/forge-std contracts/lib/openzeppelin-contracts && npm --prefix web ci
 *   node scripts/burn-map/live-check.mjs --deployment <file> [--out <report.json>]
 *   node scripts/burn-map/live-check.mjs --map 0x... --command 0x... [--commit <sha>] [--rpc <url> --rpc <url>] [--out <report.json>]
 *
 * It builds the contracts from the commit they were deployed from (Foundry needed), compares the code at both addresses
 * byte for byte with that, checks the constants, the launch factories, and asks the ML-DSA-65 precompile about real and broken signatures.
 *
 * Optional, spends real OKB: take one tile and check the result. It needs all of these flags, runs only after every
 * check above passed, and never spends more than the cap, network fee included:
 *
 *   BURN_MAP_TAKE_PRIVATE_KEY=... node scripts/burn-map/live-check.mjs --deployment <file> --take-tile <0-99> \
 *     --coin 0x... --max-spend-okb 0.006 --allow-live
 *
 * The report holds public chain data only: no key, no RPC address beyond its host name, no local path.
 * Exit code 0: all checks passed. 1: a check failed. 2: no verdict, because something could not be read or was refused.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { BUILD_ENV, exportSource, git, REPO, tool } from "./source.mjs";
import { orders, VERIFIER, verifierCases } from "./verifier-cases.mjs";

const CHAIN = 196;
/** No flag can raise this. A free tile costs 0.005 OKB. */
const HARD_CAP_OKB = "0.02";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const SWAP_ROUTER = "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA";
const V3_FACTORY = "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804";
const BURN = "0x000000000000000000000000000000000000dEaD";

class NoVerdict extends Error {}
const refuse = (message) => {
  throw new NoVerdict(message);
};

function parseArgs(argv) {
  const o = { rpc: [] };
  const values = { "--deployment": "deployment", "--map": "map", "--command": "command", "--commit": "commit", "--out": "out", "--take-tile": "tile", "--coin": "coin", "--max-spend-okb": "cap" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--allow-live") o.allowLive = true;
    else if (argv[i] === "--rpc" && argv[i + 1]) o.rpc.push(argv[++i]);
    else if (values[argv[i]] && argv[i + 1]) o[values[argv[i]]] = argv[++i];
    else refuse(`Unknown or incomplete argument: ${argv[i]}`);
  }
  if (o.rpc.length === 0) o.rpc = ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"];
  if (new Set(o.rpc.map((url) => new URL(url).host)).size < 2) refuse("Give two --rpc addresses on different hosts");
  if (!o.deployment === !(o.map && o.command)) refuse("Give either --deployment <file> or both --map and --command");
  if ([o.tile, o.coin, o.cap].some((v) => v !== undefined) && [o.tile, o.coin, o.cap].some((v) => v === undefined)) refuse("A live take needs --take-tile, --coin and --max-spend-okb together");
  if (o.allowLive && o.tile === undefined) refuse("--allow-live only applies together with --take-tile");
  if (o.tile !== undefined && !/^\d{1,2}$/.test(o.tile)) refuse("--take-tile must be a number from 0 to 99");
  return o;
}

let viem, keccak256, getAddress, isAddress;
function loadLibrary() {
  try {
    viem = createRequire(path.join(REPO, "web/package.json"))("viem");
  } catch {
    refuse("Run this first: npm --prefix web ci");
  }
  ({ keccak256, getAddress, isAddress } = viem);
}
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const text = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

const report = { tool: "scripts/burn-map/live-check.mjs", passed: false, checks: [] };
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed += 1;
  report.checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail: JSON.parse(text(detail)) }) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + text(detail)}`);
}

/** Compiles both contracts from git in a folder of their own, exactly as deploy-burn-map.mjs does. */
function build(commit) {
  const tree = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "burn-map-check-"));
  try {
    report.source = { commit, libraries: exportSource(commit, tree) };
    const cwd = path.join(tree, "contracts");
    const made = spawnSync(tool("forge"), ["build", "src/addons/BurnMap.sol", "src/addons/BurnMapCommand.sol"], { cwd, encoding: "utf8", env: { ...process.env, ...BUILD_ENV } });
    if (made.status !== 0) refuse("forge could not build the contracts. Is Foundry installed?");
    const read = (name) => {
      const json = JSON.parse(fs.readFileSync(path.join(cwd, `out/${name}.sol/${name}.json`), "utf8"));
      return { abi: json.abi, code: json.deployedBytecode.object, slots: Object.values(json.deployedBytecode.immutableReferences), compiler: json.metadata.compiler.version, settings: json.metadata.settings };
    };
    const records = (file) => JSON.parse(fs.readFileSync(path.join(tree, "deployments", file), "utf8"));
    const [v16, live] = [records("xlayer-196-v1-6.json"), records("xlayer-196.json")];
    const suites = [v16.contracts, (live.previousV1_5 ?? live).contracts].map((c) => ({ factory: c.DirectLaunchFactory, taxRouter: c.TaxRouter }));
    return { builds: { BurnMap: read("BurnMap"), BurnMapCommand: read("BurnMapCommand") }, suites };
  } finally {
    fs.rmSync(tree, { recursive: true, force: true });
  }
}

/** Runtime code of the build with the addresses the constructor wrote into it, one per group of places. */
const withAddresses = (build, addresses) => {
  let code = build.code.slice(2);
  build.slots.forEach((places, i) => {
    for (const { start, length } of places) code = code.slice(0, start * 2) + addresses[i].slice(2).toLowerCase().padStart(length * 2, "0") + code.slice((start + length) * 2);
  });
  return "0x" + code;
};
/** The build does not say which place holds which address, so every order is tried. The getters below settle it. */
const orderings = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orderings([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));

async function checkNode({ client, host, block, map, command, builds, suites, deployment }) {
  const name = (what) => `${host}: ${what}`;
  const at = { blockNumber: block };
  const read = (address, abi, functionName, args = []) => client.readContract({ address, abi, functionName, args, ...at });
  const code = async (address) => (await client.getCode({ address, ...at })) ?? "0x";

  const [mapCode, commandCode] = await Promise.all([code(map), code(command)]);
  const wanted = orderings([WOKB, SWAP_ROUTER, V3_FACTORY]).map((list) => withAddresses(builds.BurnMap, list));
  check(name("BurnMap code is the build of this source"), wanted.includes(mapCode), { keccak256: keccak256(mapCode), bytes: mapCode.length / 2 - 1 });
  const wantedCommand = withAddresses(builds.BurnMapCommand, [map]);
  check(name("BurnMapCommand code is the build of this source"), commandCode === wantedCommand, { keccak256: keccak256(commandCode), expected: keccak256(wantedCommand), bytes: commandCode.length / 2 - 1 });
  if (mapCode === "0x" || commandCode === "0x") return { mapCode, commandCode };

  const constants = async (label, address, abi, want) => {
    const got = Object.fromEntries(await Promise.all(Object.keys(want).map(async (key) => [key, await read(address, abi, key)])));
    check(name(`${label} constants`), Object.keys(want).every((key) => same(got[key], want[key])), got);
  };
  await constants("BurnMap", map, builds.BurnMap.abi, { TILES: 100n, MIN_PRICE: 5_000_000_000_000_000n, DECAY: 86_400n, POOL_FEE: 10_000, BURN_ADDRESS: BURN, wokb: WOKB, swapRouter: SWAP_ROUTER, v3Factory: V3_FACTORY });
  await constants("BurnMapCommand", command, builds.BurnMapCommand.abi, { map, VERIFIER, PUBLIC_KEY_LENGTH: 1952n, SIGNATURE_LENGTH: 3309n, ORDER_DOMAIN: keccak256(viem.toHex("OKPad Burn Map order v1")) });
  const listed = await read(map, builds.BurnMap.abi, "suites");
  check(name("launch factories and tax routers match the deployment records"), listed.length === suites.length && suites.every((s, i) => same(s.factory, listed[i].factory) && same(s.taxRouter, listed[i].taxRouter)), listed);

  for (const [what, data, want] of verifierCases) {
    const { data: answer } = await client.call({ to: VERIFIER, data, ...at });
    check(name(`ML-DSA-65 precompile, ${what}`), answer === want, { answer: answer ?? "no data (precompile not active)", expected: BigInt(want) });
  }
  const o = orders.first;
  const fields = [o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline].map(BigInt);
  const hash = await read(command, builds.BurnMapCommand.abi, "orderHash", [fields[0], Number(fields[1]), fields[2], fields[3], fields[4], fields[5]]);
  const own = keccak256(viem.concat([keccak256(viem.toHex("OKPad Burn Map order v1")), ...[BigInt(CHAIN), BigInt(command), ...fields].map((v) => viem.toHex(v, { size: 32 }))]));
  check(name("order hash equals the documented encoding"), hash === own, { hash, expected: own });

  if (deployment) {
    for (const [contract, address] of [["BurnMap", map], ["BurnMapCommand", command]]) {
      const receipt = await client.getTransactionReceipt({ hash: deployment[contract].txHash });
      check(name(`${contract} was created by the recorded transaction`), receipt.status === "success" && same(receipt.contractAddress, address), { txHash: receipt.transactionHash, block: receipt.blockNumber, gasUsed: receipt.gasUsed });
    }
  }
  return { mapCode, commandCode };
}

/** What the map holds now, for information only. */
async function readState({ client, block, map, command, builds }) {
  const at = { blockNumber: block };
  const tiles = await client.readContract({ address: map, abi: builds.BurnMap.abi, functionName: "tiles", args: [0, 100], ...at });
  const chests = await client.readContract({ address: command, abi: builds.BurnMapCommand.abi, functionName: "chestCount", ...at });
  report.state = { tilesTaken: tiles.filter((t) => t.takenAt > 0n).length, chestsOpened: Number(chests), okbInChests: viem.formatEther(await client.getBalance({ address: command, ...at })) };
}

async function takeTile({ o, clients, map, builds }) {
  const abi = builds.BurnMap.abi;
  const [client, second] = clients;
  const tile = Number(o.tile);
  if (!isAddress(o.coin)) refuse("--coin is not an address");
  if (!/^\d+(\.\d{1,18})?$/.test(o.cap)) refuse("--max-spend-okb must be a plain number");
  const cap = viem.parseEther(o.cap);
  if (cap > viem.parseEther(HARD_CAP_OKB)) refuse(`--max-spend-okb can't be more than ${HARD_CAP_OKB}`);
  const local = o.rpc.every((url) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname));
  if (!local && !o.allowLive) refuse("Refusing to spend real OKB without --allow-live");
  const key = (process.env.BURN_MAP_TAKE_PRIVATE_KEY ?? "").trim().replace(/^(0x)?/, "0x");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) refuse("BURN_MAP_TAKE_PRIVATE_KEY must be set to a 32-byte hex key for a live take");
  const account = createRequire(path.join(REPO, "web/package.json"))("viem/accounts").privateKeyToAccount(key);

  const coin = getAddress(o.coin);
  const price = await client.readContract({ address: map, abi, functionName: "priceOf", args: [tile] });
  const { timestamp } = await client.getBlock();
  const call = (minCoinsOut) => ({ account, address: map, abi, functionName: "take", args: [tile, coin, price, minCoinsOut, timestamp + 600n], value: price });
  if (price >= cap) refuse(`Tile ${tile} costs ${viem.formatEther(price)} OKB, which leaves nothing of the cap for the network fee`);
  // Both nodes say what would be burned. The lower answer, less 2%, is the least the contract may burn.
  const quotes = await Promise.all([client, second].map(async (c) => (await c.simulateContract(call(1n))).result));
  const quote = quotes[0] < quotes[1] ? quotes[0] : quotes[1];
  const request = call((quote * 98n) / 100n);
  const gas = ((await client.estimateContractGas(request)) * 13n) / 10n;
  const gasPrice = ((await client.getGasPrice()) * 5n) / 4n;
  if (price + gas * gasPrice > cap) refuse(`Price and network fee can reach ${viem.formatEther(price + gas * gasPrice)} OKB, more than the cap`);
  const erc20 = viem.parseAbi(["function balanceOf(address) view returns (uint256)"]);
  const wallet = viem.createWalletClient({ account, transport: viem.http(o.rpc[0]) });
  console.log(`Taking tile ${tile} for ${viem.formatEther(price)} OKB plus the network fee…`);
  const hash = await wallet.writeContract({ ...request, chain: null, gas, gasPrice, type: "legacy" });
  report.take = { txHash: hash, tile, coin, by: account.address, okb: viem.formatEther(price) };
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const event = viem.parseEventLogs({ abi, eventName: "TileTaken", logs: receipt.logs }).find((log) => same(log.address, map))?.args;
  const before = { blockNumber: receipt.blockNumber - 1n };
  const after = { blockNumber: receipt.blockNumber };
  const [dead0, dead1, okb0, okb1, tiles] = await Promise.all([
    client.readContract({ address: coin, abi: erc20, functionName: "balanceOf", args: [BURN], ...before }),
    client.readContract({ address: coin, abi: erc20, functionName: "balanceOf", args: [BURN], ...after }),
    client.getBalance({ address: account.address, ...before }),
    client.getBalance({ address: account.address, ...after }),
    client.readContract({ address: map, abi, functionName: "tiles", args: [tile, 1], ...after }),
  ]);
  const fee = receipt.gasUsed * receipt.effectiveGasPrice;
  Object.assign(report.take, { block: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed), networkFeeOkb: viem.formatEther(fee), coinsBurned: event?.burned.toString() });
  check("live take: confirmed, and the tile shows the coin and the wallet", receipt.status === "success" && same(tiles[0].coin, coin) && same(tiles[0].by, account.address) && tiles[0].paid === price, tiles[0]);
  check("live take: the coins burned arrived at the burn address", event && dead1 - dead0 >= event.burned && event.burned >= request.args[3], { burned: event?.burned, added: dead1 - dead0 });
  check("live take: the wallet paid the price and the network fee, nothing else", okb0 - okb1 <= price + fee && okb0 - okb1 <= cap, { paid: okb0 - okb1, price, fee });
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  loadLibrary();
  const file = o.deployment ? JSON.parse(fs.readFileSync(o.deployment, "utf8")) : null;
  const given = file ? file.contracts : { BurnMap: o.map, BurnMapCommand: o.command };
  if (!isAddress(given.BurnMap ?? "") || !isAddress(given.BurnMapCommand ?? "")) refuse("BurnMap and BurnMapCommand need two valid addresses");
  const [map, command] = [getAddress(given.BurnMap), getAddress(given.BurnMapCommand)];
  let commit;
  try {
    commit = git(REPO, "rev-parse", "--verify", `${o.commit ?? file?.commit ?? "HEAD"}^{commit}`);
  } catch {
    refuse("This checkout does not have the commit of the deployment. Run: git fetch origin");
  }
  const { builds, suites } = build(commit);
  if (builds.BurnMap.slots.length !== 3 || builds.BurnMapCommand.slots.length !== 1) refuse("The build has other fixed values than this script knows");

  const clients = o.rpc.slice(0, 2).map((url) => viem.createPublicClient({ transport: viem.http(url, { timeout: 20_000, retryCount: 2 }) }));
  const hosts = o.rpc.map((url) => new URL(url).host);
  const heads = [];
  for (const [i, client] of clients.entries()) {
    const chain = await client.getChainId();
    if (chain !== CHAIN) refuse(`${hosts[i]} is chain ${chain}, not ${CHAIN}`);
    heads.push(await client.getBlockNumber());
  }
  // One block both nodes have, so that they answer about the same moment.
  const block = heads[0] < heads[1] ? heads[0] : heads[1];
  const blocks = await Promise.all(clients.map((client) => client.getBlock({ blockNumber: block })));
  Object.assign(report, {
    checkedAt: new Date().toISOString(), chainId: CHAIN, block: Number(block), blockHash: blocks[0].hash, blockTime: new Date(Number(blocks[0].timestamp) * 1000).toISOString(), rpcHosts: hosts.slice(0, 2),
    build: { compiler: builds.BurnMap.compiler, evmVersion: builds.BurnMap.settings.evmVersion, optimizer: builds.BurnMap.settings.optimizer, viaIR: builds.BurnMap.settings.viaIR },
    contracts: { BurnMap: { address: map }, BurnMapCommand: { address: command } }, explorer: `https://www.okx.com/web3/explorer/xlayer/address/${map}`,
  });
  check("both nodes are on the same chain", blocks[0].hash === blocks[1].hash, blocks.map((b) => b.hash));
  const seen = [];
  for (const [i, client] of clients.entries()) seen.push(await checkNode({ client, host: hosts[i], block, map, command, builds, suites, deployment: file?.deployments }));
  report.contracts.BurnMap.codeHash = keccak256(seen[0].mapCode);
  report.contracts.BurnMapCommand.codeHash = keccak256(seen[0].commandCode);
  if (failed === 0) await readState({ client: clients[0], block, map, command, builds });
  if (o.tile !== undefined) {
    if (failed) refuse("No tile was taken, because a check failed");
    await takeTile({ o, clients, map, builds });
  }
}

let outcome = 2;
const target = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
try {
  await main();
  outcome = failed ? 1 : 0;
} catch (error) {
  // Errors of the RPC library carry the full RPC address, which can hold an access key. Only its short text is used.
  const reason = error instanceof NoVerdict ? error.message : (error.shortMessage ?? error.message).split("\n")[0].replace(/https?:\/\/\S+/g, "(address)");
  report.stopped = reason;
  console.error(`No verdict: ${reason}`);
  if (failed) outcome = 1;
}
report.passed = outcome === 0;
if (target) {
  fs.writeFileSync(target, JSON.stringify(report, null, 2) + "\n");
  console.log(`Report: ${target}`);
}
console.log(outcome === 0 ? `All ${report.checks.length} checks passed.` : failed ? `${failed} of ${report.checks.length} checks FAILED.` : "Not finished.");
process.exit(outcome);
