import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { register } from "node:module";
import test from "node:test";
import { createPublicClient, http, parseAbi } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { ALL_SUITES } = await import("../suites.ts");

const FORK_RPC = "https://rpc.xlayer.tech";
const PORT = 18546;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rpc(url: string, method: string, params: unknown[] = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

async function startFork(): Promise<{ url: string; child: ChildProcess }> {
  const url = `http://127.0.0.1:${PORT}`;
  const child = spawn("anvil", ["--fork-url", FORK_RPC, "--port", String(PORT), "--chain-id", "196", "--silent"], {
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    try {
      const id = Number(BigInt(await rpc(url, "eth_chainId")));
      if (id === 196) return { url, child };
    } catch {
      await wait(250);
    }
  }
  child.kill();
  throw new Error("anvil fork did not start");
}

const feeAbi = parseAbi([
  "function totalOkbSpentOnBuybacks() view returns (uint256)",
  "function totalMainTokenBurned() view returns (uint256)",
  "function totalTreasuryFeesAccrued() view returns (uint256)",
  "function totalCreatorFeesAccrued() view returns (uint256)",
]);

test("proof buyback and burn totals match fee-router reads on a fork", { timeout: 180_000 }, async (t) => {
  let child: ChildProcess | undefined;
  try {
    const fork = await startFork();
    child = fork.child;
    process.env.METRICS_RPC_URL = fork.url;
    const { buildLiveMetrics } = await import("../metrics/service.ts");
    const metrics = await buildLiveMetrics("mainnet", { budgetMs: 120_000, includeHiddenTokens: true });
    const client = createPublicClient({ transport: http(fork.url) });
    assert.equal(metrics.proof.versions.length, ALL_SUITES.length);
    for (const suite of ALL_SUITES) {
      const row = metrics.proof.versions.find((item) => item.feeRouter.toLowerCase() === suite.feeRouter.toLowerCase());
      assert.ok(row, `missing proof row for ${suite.label}`);
      const spent = await client.readContract({ address: suite.feeRouter, abi: feeAbi, functionName: "totalOkbSpentOnBuybacks" });
      const burned = await client.readContract({ address: suite.feeRouter, abi: feeAbi, functionName: "totalMainTokenBurned" });
      const treasury = await client.readContract({ address: suite.feeRouter, abi: feeAbi, functionName: "totalTreasuryFeesAccrued" });
      const creator = await client.readContract({ address: suite.feeRouter, abi: feeAbi, functionName: "totalCreatorFeesAccrued" });
      assert.equal(row.buybackOkb, formatOkb(spent));
      assert.equal(row.tokensBurned, formatToken(burned, row.mainTokenDecimals));
      assert.equal(row.treasuryOkb, formatOkb(treasury));
      assert.equal(row.creatorOkb, formatOkb(creator));
      const burnSum = row.burns.reduce((sum, item) => sum + Number(item.amount), 0);
      if (metrics.coverage.complete && burned > 0n) {
        assert.ok(Math.abs(burnSum - Number(row.tokensBurned)) < 1e-6, `burn txs ${burnSum} != ${row.tokensBurned}`);
      }
      for (const burn of row.burns) assert.match(burn.txHash, /^0x[0-9a-fA-F]{64}$/);
    }
  } catch (error) {
    const message = String(error);
    if (message.includes("anvil") || message.includes("ENOENT") || message.includes("not found")) {
      t.skip("anvil is not available");
      return;
    }
    throw error;
  } finally {
    child?.kill();
  }
});

function formatOkb(value: bigint): string {
  return formatToken(value, 18);
}

function formatToken(value: bigint, decimals: number): string {
  if (value === 0n) return "0";
  const raw = value.toString().padStart(decimals + 1, "0");
  const whole = raw.slice(0, -decimals);
  const frac = raw.slice(-decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
