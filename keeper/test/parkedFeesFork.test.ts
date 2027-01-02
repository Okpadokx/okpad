import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, encodeAbiParameters, pad, toHex, type Address } from "viem";
import { RpcClient } from "../src/rpc.js";
import { loadConfig } from "../src/config.js";
import { lpLockerAbi } from "../src/abis.js";
import { readContract } from "../src/chain.js";
import { clearParkedTokenFees, listLaunchPools, twapAvailable, type LaunchPool } from "../src/oracle.js";
import { TxExecutor } from "../src/tx.js";
import type { TxOutcome } from "../src/tx.js";

/**
 * X Layer mainnet fork check for parked token fees.
 *
 * Needs a local anvil fork, never the live RPC:
 *   anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --port 8566
 *   KEEPER_FORK_RPC_URL=http://127.0.0.1:8566 npm test
 *
 * The test writes pendingTokenFees for TSTH only on the fork (anvil_setStorageAt), so the
 * locker holds fewer tokens than pending and the token-fee swap fails. LpLocker catches that
 * failure and restores pendingTokenFees, so collectFeesForToken succeeds while fees stay parked.
 */
const FORK = process.env.KEEPER_FORK_RPC_URL?.trim();
const TSTH = "0xBCF3D8DBDaA5088778A7B6A80bABdeCe3B34395a" as Address;
const PENDING_SLOT = 4n; // LpLocker.pendingTokenFees

async function rpcCall(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(method + ": " + body.error.message);
  return body.result;
}

test("fork: a simulated parked-fee clear whose swap fails still reports the fees as parked", { skip: !FORK }, async () => {
  const url = FORK!;
  // Refuse anything that is not a local anvil fork.
  const version = String(await rpcCall(url, "web3_clientVersion", []));
  assert.match(version, /anvil/i, "KEEPER_FORK_RPC_URL must point at a local anvil fork, got " + version);
  assert.equal(Number(BigInt(String(await rpcCall(url, "eth_chainId", [])))), 196);

  const log = () => {};
  const rpc = new RpcClient({ urls: [url], timeoutMs: 30_000, maxRetries: 2, log });
  const config = loadConfig({ KEEPER_RPC_URLS: url });
  const locker = config.addresses.lpLocker;
  const key = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [TSTH, PENDING_SLOT]));
  const snapshot = await rpcCall(url, "evm_snapshot", []);
  try {
    const parked = 10n ** 21n;
    await rpcCall(url, "anvil_setStorageAt", [locker, key, pad(toHex(parked), { size: 32 })]);
    const pending = async () => readContract<bigint>(rpc, locker, lpLockerAbi, "pendingTokenFees", [TSTH], "latest");
    assert.equal(await pending(), parked);

    const block = await rpc.blockNumber();
    const pools: LaunchPool[] = await listLaunchPools(rpc, config, block);
    const tsth = pools.find((p) => p.token.toLowerCase() === TSTH.toLowerCase());
    assert.ok(tsth, "TSTH is listed");
    assert.equal(tsth!.dividend, false);
    assert.equal(await twapAvailable(rpc, tsth!.pool, block), true, "TWAP available, so the keeper attempts the clear");

    // Read-only simulation of the clearing call succeeds.
    const sim = await rpc.call({
      to: locker,
      data: (await import("../src/chain.js")).encodeCall(lpLockerAbi, "collectFeesForToken", [TSTH]),
      from: "0x000000000000000000000000000000000000dEaD",
    });
    assert.ok(typeof sim === "string");

    const executor = new TxExecutor({
      rpc,
      chainId: 196,
      dryRun: true,
      simulationSender: "0x000000000000000000000000000000000000dEaD",
      gasLimitBufferBps: 2000n,
      txTimeoutMs: 30_000,
      maxAttempts: 1,
      log,
    });
    const outcomes: TxOutcome[] = [];
    const warnings: string[] = [];
    await clearParkedTokenFees({
      rpc,
      config,
      pools,
      runCall: async (call, outs) => {
        const o = await executor.execute({ to: call.to, data: call.data, label: call.label, minGasLimit: call.minGasLimit }, call.benignReverts);
        outs.push(o);
        return o;
      },
      outcomes,
      log,
      warnings,
    });
    const clear = outcomes.find((o) => o.label.includes("TSTH"));
    assert.equal(clear?.status, "simulated", outcomes.map((o) => o.label + ":" + o.status).join(" | "));
    const after = await pending();
    assert.equal(after, parked, "dry run leaves pending unchanged");
    assert.ok(
      warnings.some((w) => w.includes("TSTH") && w.includes("still parked")),
      "expected a parked-fee warning for TSTH, got: " + warnings.join(" | "),
    );

    // On the fork only: execute the same call and confirm the fees really stay parked.
    await rpcCall(url, "anvil_impersonateAccount", ["0x000000000000000000000000000000000000dEaD"]);
    await rpcCall(url, "anvil_setBalance", ["0x000000000000000000000000000000000000dEaD", "0xde0b6b3a7640000"]);
    const hash = String(
      await rpcCall(url, "eth_sendTransaction", [
        {
          from: "0x000000000000000000000000000000000000dEaD",
          to: locker,
          data: (await import("../src/chain.js")).encodeCall(lpLockerAbi, "collectFeesForToken", [TSTH]),
        },
      ]),
    );
    let receipt: { status: string } | null = null;
    for (let i = 0; i < 50 && !receipt; i++) {
      receipt = (await rpcCall(url, "eth_getTransactionReceipt", [hash])) as { status: string } | null;
      if (!receipt) await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(receipt?.status, "0x1", "fork collect succeeds");
    const mined = await pending();
    assert.ok(mined >= parked, `fees stay parked after the fork collect: ${mined}`);
    console.log(`fork collect tx ${hash} status ${receipt?.status}; pending before ${parked}, after ${mined}`);
  } finally {
    await rpcCall(url, "evm_revert", [snapshot]);
  }
});
