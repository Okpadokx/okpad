import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readCoinFacts } from "../coinWarningReads.ts";
import { buildCoinWarnings } from "../coinWarnings.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const rpc = "http://127.0.0.1:18546";
const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const account = privateKeyToAccount(key);

let artifactDir = "";

function artifact(name: string): { abi: unknown; bytecode: Hex } {
  const raw = JSON.parse(readFileSync(join(artifactDir, "CoinWarningMocks.sol", `${name}.json`), "utf8")) as {
    abi: unknown;
    bytecode: { object: Hex };
  };
  return { abi: raw.abi, bytecode: raw.bytecode.object };
}

async function waitForRpc(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // anvil is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("anvil did not start");
}

test("fork reads warn for each risk and stay quiet on a clean coin", async (t) => {
  const anvilBin = spawnSync("bash", ["-lc", "command -v anvil || true"], { encoding: "utf8" }).stdout.trim()
    || join(process.env.HOME ?? "", ".foundry/bin/anvil");
  const forgeBin = spawnSync("bash", ["-lc", "command -v forge || true"], { encoding: "utf8" }).stdout.trim()
    || join(process.env.HOME ?? "", ".foundry/bin/forge");

  const project = mkdtempSync(join(tmpdir(), "coin-warn-"));
  mkdirSync(join(project, "src"));
  copyFileSync(join(root, "test/fixtures/CoinWarningMocks.sol"), join(project, "src/CoinWarningMocks.sol"));
  const built = spawnSync(forgeBin, ["build"], { cwd: project, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr || built.stdout);
  artifactDir = join(project, "out");

  let anvil: ChildProcess | undefined;
  t.after(() => anvil?.kill("SIGTERM"));
  anvil = spawn(
    anvilBin,
    ["--port", "18546", "--fork-url", "https://rpc.xlayer.tech", "--chain-id", "196", "--silent"],
    { stdio: "ignore" },
  );
  await waitForRpc();

  const chain = defineChain({
    id: 196,
    name: "X Layer fork",
    nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(rpc) });
  const wallet = createWalletClient({ account, chain, transport: http(rpc) });
  const coin = artifact("WarningCoin");
  const lockerArt = artifact("WarningLocker");

  async function deploy(art: { abi: unknown; bytecode: Hex }, args: unknown[]): Promise<Address> {
    const hash = await wallet.deployContract({ abi: art.abi as never, bytecode: art.bytecode, args: args as never });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.ok(receipt.contractAddress);
    return receipt.contractAddress;
  }

  const forever = await deploy(lockerArt, [0n]);
  const soon = await deploy(lockerArt, [BigInt(Math.floor(Date.now() / 1000) + 2 * 24 * 60 * 60)]);
  const creator = account.address;
  const supply = 1_000_000n * 10n ** 18n;

  async function coinAt(args: unknown[]): Promise<Address> {
    return deploy(coin, args);
  }

  const clean = await coinAt(["River Stone", "RIVR", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply, forever]);
  const taxed = await coinAt(["Tax Coin", "TAXX", creator, 10_000n * 10n ** 18n, 6n, 6n, supply, supply, forever]);
  const walletCap = await coinAt(["Wallet Cap", "WCAP", creator, 10_000n * 10n ** 18n, 0n, 0n, supply / 20n, supply, forever]);
  const txCap = await coinAt(["Trade Cap", "TCAP", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply / 50n, forever]);
  const whale = await coinAt(["Whale Coin", "WHAL", creator, supply / 5n, 0n, 0n, supply, supply, forever]);
  const unlocked = await coinAt(["Open Pool", "OPEN", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply, "0x0000000000000000000000000000000000000000"]);
  const unlocking = await coinAt(["Soon Pool", "SOON", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply, soon]);
  const copy = await coinAt(["Bitcoin", "BTC", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply, forever]);
  const brand = await coinAt(["OKPad", "PADX", creator, 10_000n * 10n ** 18n, 0n, 0n, supply, supply, forever]);

  async function kinds(address: Address): Promise<string[]> {
    const facts = await readCoinFacts(publicClient, address);
    return buildCoinWarnings(facts).map((warning) => warning.kind);
  }

  assert.deepEqual(await kinds(clean), []);
  assert.deepEqual(await kinds(taxed), ["tax"]);
  assert.deepEqual(await kinds(walletCap), ["max-wallet"]);
  assert.deepEqual(await kinds(txCap), ["max-tx"]);
  assert.deepEqual(await kinds(whale), ["creator-share"]);
  assert.deepEqual(await kinds(unlocked), ["liquidity"]);
  assert.deepEqual(await kinds(unlocking), ["liquidity"]);
  assert.equal((await kinds(copy)).includes("copycat"), true);
  assert.equal((await kinds(brand)).includes("copycat"), true);
});
