#!/usr/bin/env node
/**
 * Closes a set of contracts to new launches, or opens it again, by turning its 29 quotes off or on.
 * Tokens that already exist keep trading, collecting and paying out either way.
 *
 *   node scripts/v16/set-quotes.mjs --version 1.5 --status          read only, no key needed
 *   node scripts/v16/set-quotes.mjs --version 1.5 --off             29 transactions from the owner wallet
 *   node scripts/v16/set-quotes.mjs --version 1.6 --on
 *
 * The owner key is asked for in the terminal and not shown (or read from XLAYER_DEPLOYER_PRIVATE_KEY). It is never
 * printed or saved. Quotes that are already in the wanted state are skipped, so it is safe to run again after an
 * interruption. Works before and after the V1.6 switch and after a rollback.
 * Options: --rpc <url> (default https://rpc.xlayer.tech), --yes (do not ask before sending).
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), "utf8"));

/** Factory of a version, wherever the repository currently records it. */
export function factoryFor(version, manifest, v16File) {
  if (version === "1.5") return String(manifest.version).startsWith("1.5") ? manifest.contracts.DirectLaunchFactory : manifest.previousV1_5?.contracts?.DirectLaunchFactory;
  if (version === "1.6") return String(manifest.version).startsWith("1.6") ? manifest.contracts.DirectLaunchFactory : v16File?.contracts?.DirectLaunchFactory;
  throw new Error("--version must be 1.5 or 1.6");
}

function ask(question, hidden) {
  if (!process.stdin.isTTY) throw new Error("run this in a terminal, or set XLAYER_DEPLOYER_PRIVATE_KEY and add --yes");
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
    if (hidden) rl._writeToOutput = () => {};
  });
}

async function main(argv) {
  const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const wanted = argv.includes("--on") ? true : argv.includes("--off") ? false : null;
  if (argv.includes("--help") || (wanted === null && !argv.includes("--status")) || (argv.includes("--on") && argv.includes("--off"))) {
    throw new Error("usage: node scripts/v16/set-quotes.mjs --version 1.5|1.6 --status|--off|--on [--rpc <url>] [--yes]");
  }
  const viemDir = ["web", "sdk", "keeper"].map((d) => path.join(REPO, d, "node_modules/viem/_esm")).find((d) => fs.existsSync(d));
  if (!viemDir) throw new Error("run this first: npm --prefix web ci");
  const viem = await import(pathToFileURL(path.join(viemDir, "index.js")).href);
  const { privateKeyToAccount } = await import(pathToFileURL(path.join(viemDir, "accounts/index.js")).href);

  const version = opt("--version");
  const v16Path = "deployments/xlayer-196-v1-6.json";
  const factory = factoryFor(version, readJson("deployments/xlayer-196.json"), fs.existsSync(path.join(REPO, v16Path)) ? readJson(v16Path) : null);
  if (!factory) throw new Error(`this repository has no V${version} deployment on record`);
  const quotes = readJson("deployments/xlayer-196-quotes.json").quotes;
  const abi = viem.parseAbi([
    "function owner() view returns (address)",
    "function quoteConfig(address) view returns (bool,uint8,uint256,uint256,uint256)",
    "function setQuote(address,bool,uint8,uint256,uint256,uint256)",
  ]);
  const transport = viem.http(opt("--rpc") ?? "https://rpc.xlayer.tech", { retryCount: 5, retryDelay: 500 });
  const pub = viem.createPublicClient({ transport });
  if ((await pub.getChainId()) !== 196) throw new Error("that RPC is not X Layer (chain 196)");
  const isOn = async (q) => (await pub.readContract({ address: factory, abi, functionName: "quoteConfig", args: [q.address] }))[0];
  const states = [];
  for (const q of quotes) states.push(await isOn(q));
  const onCount = states.filter(Boolean).length;
  console.log(`V${version} launch contract ${factory}: ${onCount} of ${quotes.length} quotes are on.`);
  if (wanted === null) return;

  const todo = quotes.filter((_, i) => states[i] !== wanted);
  if (todo.length === 0) return console.log(`Nothing to do: all quotes are already ${wanted ? "on" : "off"}.`);
  const owner = await pub.readContract({ address: factory, abi, functionName: "owner" });
  if ((await pub.getCode({ address: owner })) !== undefined) {
    throw new Error(`the owner ${owner} is a contract (multisig or timelock), so this change has to go through it. See scripts/v16/MULTISIG.md`);
  }
  let key = process.env.XLAYER_DEPLOYER_PRIVATE_KEY?.trim() || (await ask("Owner wallet private key (typing stays invisible): ", true));
  if (!key.startsWith("0x")) key = "0x" + key;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("that is not a private key (64 letters and digits, with or without 0x)");
  const account = privateKeyToAccount(key);
  if (account.address.toLowerCase() !== owner.toLowerCase()) throw new Error(`that key belongs to ${account.address}, but the owner is ${owner}. Nothing was sent.`);
  console.log(`About to turn ${todo.length} V${version} quotes ${wanted ? "ON (new launches possible)" : "OFF (no new launches)"}, ${todo.length} transactions from ${owner}.`);
  if (!argv.includes("--yes") && (await ask("Type yes to continue: ")) !== "yes") return console.log("Nothing was sent.");

  const wallet = viem.createWalletClient({ account, transport });
  for (const [i, q] of todo.entries()) {
    const args = [q.address, wanted, q.decimals, ...q.presetsWei.map(BigInt)];
    const request = { address: factory, abi, functionName: "setQuote", args };
    const gas = ((await pub.estimateContractGas({ ...request, account })) * 3n) / 2n;
    const hash = await wallet.writeContract({ ...request, gas, chain: null });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== "success") throw new Error(`${q.symbol} failed: ${hash}. Run the same command again to continue.`);
    console.log(`${i + 1}/${todo.length} ${q.symbol} ${wanted ? "on" : "off"}  ${hash}`);
  }
  const wrong = [];
  for (const q of quotes) if ((await isOn(q)) !== wanted) wrong.push(q.symbol);
  if (wrong.length) throw new Error("still not " + (wanted ? "on" : "off") + ": " + wrong.join(", ") + ". Run the same command again.");
  console.log(`Done: all ${quotes.length} V${version} quotes are ${wanted ? "on" : "off"}.`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error("set-quotes: " + (e.shortMessage ?? e.message));
    process.exit(1);
  });
}
