/**
 * Local stand-in for X Layer: anvil with chain id 196 and the real Uniswap V3 bytecode (from Uniswap's own npm
 * packages) at the addresses X Layer uses, plus the 29 quote tokens and the pools between them and OKB.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ADDR = {
  v3Factory: "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804",
  npm: "0x315e413A11AB0df498eF83873012430ca36638Ae",
  router: "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA",
  quoter: "0xD1b797D92d87B688193A2B976eFc8D577D204343",
  multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  wokb: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
  usdc: "0xB6CEceAB302E2E4948951eE7843FC24E92933061",
  usdg: "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8",
};
const ZERO = "0x0000000000000000000000000000000000000000";
const OKB_USD = 84.4;
const PRESET_USD = 3000; // deployments/xlayer-196-quotes.json: preset 0 of every ERC-20 quote is about $3,000
const PACKAGES = ["@uniswap/v3-core@1.0.1", "@uniswap/v3-periphery@1.4.4", "@uniswap/swap-router-contracts@1.3.1"];

export async function loadViem(repo) {
  const dir = path.join(repo, "web/node_modules/viem/_esm");
  const viem = await import(pathToFileURL(path.join(dir, "index.js")).href);
  const accounts = await import(pathToFileURL(path.join(dir, "accounts/index.js")).href);
  return { ...viem, ...accounts };
}

export function rpcClient(url) {
  let id = 0;
  return async (method, params = []) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
}

/** Starts a fresh anvil. Refuses a port that already answers, so it never touches someone else's node. */
export async function startAnvil({ port, genesisBlock, timestamp, log }) {
  const url = `http://127.0.0.1:${port}`;
  if (await fetch(url, { method: "POST", body: "{}" }).then(() => true, () => false)) {
    throw new Error(`port ${port} is already in use; pass another one with --port`);
  }
  const child = spawn(
    "anvil",
    ["--port", String(port), "--chain-id", "196", "--number", String(genesisBlock), "--timestamp", String(timestamp),
      "--hardfork", "cancun", "--gas-limit", "60000000", "--block-base-fee-per-gas", "20000000", "--disable-min-priority-fee",
      "--accounts", "10", "--balance", "1000000", "--silent"],
    { stdio: ["ignore", fs.openSync(log, "w"), fs.openSync(log, "a")] },
  );
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("anvil stopped: " + fs.readFileSync(log, "utf8"));
    if (await rpcClient(url)("eth_chainId").then((v) => v === "0xc4", () => false)) return { child, url };
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("anvil did not start");
}

/** Downloads the Uniswap packages once (no install scripts are run) and returns an artifact reader. */
export function uniswapArtifacts(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const spec of PACKAGES) {
    const target = path.join(dir, spec.slice(9).split("@")[0]);
    if (fs.existsSync(target)) continue;
    const packed = spawnSync("npm", ["pack", spec, "--silent", "--pack-destination", dir], { encoding: "utf8" });
    if (packed.status !== 0) throw new Error("npm pack " + spec + " failed: " + packed.stderr);
    fs.mkdirSync(target + ".tmp");
    const untar = spawnSync("tar", ["xzf", path.join(dir, packed.stdout.trim().split("\n").pop()), "-C", target + ".tmp"]);
    if (untar.status !== 0) throw new Error("could not unpack " + spec);
    fs.renameSync(target + ".tmp", target);
  }
  return (pkg, file) => {
    const name = path.basename(file);
    const json = JSON.parse(fs.readFileSync(path.join(dir, pkg, "package/artifacts/contracts", file + ".sol", name + ".json"), "utf8"));
    if (Object.keys(json.linkReferences ?? {}).length) throw new Error(name + " needs linking");
    return json;
  };
}

export function compileHelpers(solFile, workDir, { viaIR = false } = {}) {
  const root = path.join(workDir, "helpers");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.copyFileSync(solFile, path.join(root, "src/Helpers.sol"));
  fs.writeFileSync(path.join(root, "foundry.toml"), '[profile.default]\nsolc_version = "0.8.33"\nevm_version = "cancun"\noptimizer = true\n' + (viaIR ? "via_ir = true\n" : ""));
  const r = spawnSync("forge", ["build", "--root", root], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("helper build failed: " + r.stdout + r.stderr);
  return (name) => JSON.parse(fs.readFileSync(path.join(root, "out/Helpers.sol", name + ".json"), "utf8"));
}

export function sqrtBig(n) {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

export async function buildWorld({ viem, rpc, url, account, artifact, helper, quotes, routes }) {
  const pub = viem.createPublicClient({ transport: viem.http(url), pollingInterval: 20 });
  const wallet = viem.createWalletClient({ account, transport: viem.http(url) });
  const send = async (address, abi, functionName, args = [], value = 0n) => {
    const hash = await wallet.writeContract({ address, abi, functionName, args, value, chain: null });
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(functionName + " reverted");
    return receipt;
  };

  /**
   * Runs a constructor AT a fixed address: the init code sits at a helper address and a minimal proxy at the
   * target delegatecalls it, so storage and immutables (including address(this)) are what a deployment there gives.
   */
  let scratch = 0xdead0000n;
  const placeAt = async (target, json, args = []) => {
    const init = viem.encodeDeployData({ abi: json.abi, bytecode: json.bytecode.object ?? json.bytecode, args });
    const holder = viem.toHex(++scratch, { size: 20 });
    await rpc("anvil_setCode", [holder, init]);
    await rpc("anvil_setCode", [target, "0x363d3d373d3d3d363d73" + holder.slice(2) + "5af43d82803e903d91602b57fd5bf3"]);
    const call = { from: account.address, to: target, gas: "0x2625a00" };
    const runtime = await rpc("eth_call", [call, "latest"]);
    const hash = await rpc("eth_sendTransaction", [call]);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success" || runtime.length < 100) throw new Error("could not place a contract at " + target);
    await rpc("anvil_setCode", [target, runtime]);
    await rpc("anvil_setCode", [holder, "0x"]);
  };

  const token = helper("RehearsalToken");
  const factory = artifact("v3-core", "UniswapV3Factory");
  const poolAbi = artifact("v3-core", "UniswapV3Pool").abi;
  const npm = artifact("v3-periphery", "NonfungiblePositionManager");
  const router = artifact("swap-router-contracts", "SwapRouter02");
  await placeAt(ADDR.v3Factory, factory);
  await placeAt(ADDR.wokb, token, ["Wrapped OKB", "WOKB", 18]);
  await placeAt(ADDR.npm, npm, [ADDR.v3Factory, ADDR.wokb, ZERO]);
  await placeAt(ADDR.router, router, [ZERO, ADDR.v3Factory, ADDR.npm, ADDR.wokb]);
  await placeAt(ADDR.quoter, artifact("swap-router-contracts", "lens/QuoterV2"), [ADDR.v3Factory, ADDR.wokb]);
  await placeAt(ADDR.multicall3, helper("RehearsalMulticall3"));
  for (const q of quotes) {
    if (q.address.toLowerCase() !== ADDR.wokb.toLowerCase()) await placeAt(q.address, token, [q.symbol, q.symbol, q.decimals]);
  }

  // Smallest units of a quote asset for a dollar amount. OKB uses a fixed price, ERC-20s their $3,000 preset.
  const units = (address, usd) => {
    if (address.toLowerCase() === ADDR.wokb.toLowerCase()) return BigInt(Math.round((usd / OKB_USD) * 1e6)) * 10n ** 12n;
    const q = quotes.find((x) => x.address.toLowerCase() === address.toLowerCase());
    return (BigInt(q.presetsWei[0]) * BigInt(Math.round(usd * 100))) / BigInt(PRESET_USD * 100);
  };
  const pools = [];
  for (const { a, b, usd } of routes) {
    const [t0, t1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
    const [amount0, amount1] = [units(t0, usd), units(t1, usd)];
    for (const [t, amount] of [[t0, amount0], [t1, amount1]]) {
      if (t.toLowerCase() === ADDR.wokb.toLowerCase()) await send(t, token.abi, "deposit", [], amount);
      else await send(t, token.abi, "mint", [account.address, amount]);
      await send(t, token.abi, "approve", [ADDR.npm, amount]);
    }
    const sqrtPriceX96 = sqrtBig((amount1 << 192n) / amount0);
    await send(ADDR.npm, npm.abi, "createAndInitializePoolIfNecessary", [t0, t1, 500, sqrtPriceX96]);
    await send(ADDR.npm, npm.abi, "mint", [{
      token0: t0, token1: t1, fee: 500, tickLower: -887270, tickUpper: 887270, amount0Desired: amount0, amount1Desired: amount1,
      amount0Min: 0n, amount1Min: 0n, recipient: account.address, deadline: 2n ** 40n,
    }]);
    const pool = await pub.readContract({ address: ADDR.v3Factory, abi: factory.abi, functionName: "getPool", args: [t0, t1, 500] });
    await send(pool, poolAbi, "increaseObservationCardinalityNext", [50]);
    pools.push(pool);
  }
  return { pub, wallet, send, placeAt, units, pools, tokenAbi: token.abi, routerAbi: router.abi, poolAbi };
}
