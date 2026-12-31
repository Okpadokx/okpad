/** predictToken off-chain must match the live factory on an anvil fork of X Layer. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { register } from "node:module";
import test from "node:test";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const { predictTokenOffchain, predictTokenOnchain, readerFromClient, hasOkAddressEnding } = await import("../okAddress.ts");
const { mineOkAddress } = await import("../okAddressMine.ts");
const { LAUNCHPAD_ADDRESS } = await import("../config.ts");
const { launchpadAbi } = await import("../abi.ts");

const RPC_FORK = "https://rpc.xlayer.tech";
const PORT = 18547;
const LOCAL = `http://127.0.0.1:${PORT}`;
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const FACTORY = LAUNCHPAD_ADDRESS as Address;

function whichAnvil(): string {
  return process.env.ANVIL_PATH || "anvil";
}

async function waitForRpc(url: string, ms = 60_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("anvil fork did not start");
}

async function startFork(): Promise<ChildProcess> {
  const child = spawn(
    whichAnvil(),
    ["--fork-url", RPC_FORK, "--chain-id", "196", "--port", String(PORT), "--silent"],
    { stdio: "ignore" },
  );
  await waitForRpc(LOCAL);
  return child;
}

test("off-chain predictToken matches the factory on an X Layer fork, and a launch lands on the mined 0C0C address", { timeout: 180_000 }, async (t) => {
  const anvil = await startFork();
  t.after(() => {
    anvil.kill("SIGTERM");
  });

  const publicClient = createPublicClient({ transport: http(LOCAL) });
  const account = privateKeyToAccount(KEY);
  const wallet = createWalletClient({ account, transport: http(LOCAL) });
  const reader = readerFromClient(publicClient, FACTORY);

  const salt = ("0x" + "11".repeat(32)) as Hex;
  const off = await predictTokenOffchain(reader, account.address, "ForkCoin", "FORK", salt, FACTORY);
  const on = await predictTokenOnchain(publicClient, account.address, "ForkCoin", "FORK", salt, FACTORY);
  assert.equal(off.address.toLowerCase(), on.toLowerCase());

  const launchInputs = await predictTokenOffchain(reader, account.address, "OkCoin", "OKC", salt, FACTORY);
  const mined = mineOkAddress({
    creator: account.address,
    name: "OkCoin",
    symbol: "OKC",
    inputs: launchInputs.inputs,
    timeoutMs: 60_000,
  });
  assert.equal(mined.found, true);
  assert.equal(hasOkAddressEnding(mined.address!), true);

  const predicted = await predictTokenOnchain(publicClient, account.address, "OkCoin", "OKC", mined.salt!, FACTORY);
  assert.equal(predicted, mined.address);

  const fee = (await publicClient.readContract({
    address: FACTORY,
    abi: [{ type: "function", name: "launchFeeOKB", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }],
    functionName: "launchFeeOKB",
  })) as bigint;

  const hash = await wallet.writeContract({
    account,
    chain: null,
    address: FACTORY,
    abi: launchpadAbi,
    functionName: "launch",
    args: ["OkCoin", "OKC", "fork", "0x0000000000000000000000000000000000000000", 0, mined.salt!, 0n],
    value: fee,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");

  const launched = await publicClient.readContract({
    address: FACTORY,
    abi: launchpadAbi,
    functionName: "predictToken",
    args: [account.address, "OkCoin", "OKC", mined.salt!],
  }).catch(() => predicted);

  // After launch, nonce moved so predictToken with the same salt is the next address.
  // The launched token is the receipt log / factory isLaunchToken.
  const code = await publicClient.getBytecode({ address: mined.address! });
  assert.ok(code && code !== "0x", "token contract exists at the mined address");
  const isLaunch = (await publicClient.readContract({
    address: FACTORY,
    abi: [{ type: "function", name: "isLaunchToken", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }] }],
    functionName: "isLaunchToken",
    args: [mined.address!],
  })) as boolean;
  assert.equal(isLaunch, true);

  console.log("fork launch tx", hash);
  console.log("fork launch address", mined.address);
  void launched;
});
