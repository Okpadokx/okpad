/**
 * Anvil-fork checks against X Layer. Skipped unless ANVIL_FORK_RPC is set
 * (example: http://127.0.0.1:18547 with anvil --fork-url https://rpc.xlayer.tech).
 * Writes only to the local fork. Uses a public anvil test key.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseTransaction, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadConfig } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { reportHasFailure, runOnce } from "../src/runner.js";
import { TxExecutor } from "../src/tx.js";
import { AutoDividendAdapter } from "../src/autoAdapter.js";

const FORK = process.env.ANVIL_FORK_RPC?.trim();
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const ACCOUNT = privateKeyToAccount(KEY);

async function rpcCall(url: string, method: string, params: unknown[] = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

function liveSetup(rpcUrl: string, env: Record<string, string> = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), "keeper-fork-")), "state.json");
  const config = loadConfig(
    {
      OKPAD_KEEPER_PRIVATE_KEY: KEY,
      KEEPER_RPC_URLS: rpcUrl,
      KEEPER_STATE_PATH: statePath,
      KEEPER_LIVE_PRICES: "false",
      KEEPER_CONFIRMATIONS: "0",
      KEEPER_START_BLOCK: env.KEEPER_START_BLOCK ?? "1",
      KEEPER_MAX_SCAN_BLOCKS: "200",
      KEEPER_RUN_BUYBACKS: "false",
      KEEPER_COLLECT_STANDARD_TOKENS: "false",
      KEEPER_GROW_POOL_ORACLES: "false",
      KEEPER_CLEAR_PARKED_FEES: "false",
      KEEPER_SWEEP_TREASURY: "true",
      KEEPER_TX_TIMEOUT_MS: "1500",
      ...env,
    },
    { execute: true },
  );
  const rpc = new RpcClient({ urls: [rpcUrl], timeoutMs: 20_000, maxRetries: 2 });
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: false,
    account: ACCOUNT,
    gasLimitBufferBps: config.gasLimitBufferBps,
    txTimeoutMs: 1500,
    maxAttempts: 1,
  });
  return { config, rpc, executor, statePath };
}

test("fork: RPC fails over from a dead URL to the anvil X Layer fork", { skip: !FORK }, async () => {
  const client = new RpcClient({
    urls: ["http://127.0.0.1:1", FORK!],
    timeoutMs: 500,
    maxRetries: 2,
    sleep: async () => {},
  });
  assert.equal(await client.chainId(), 196);
  assert.ok(client.stats.failovers >= 1);
  const head = await client.blockNumber();
  assert.ok(head > 70_000_000n, "fork head looks like X Layer");
});

test("fork: live keeper aborts below the reserve and does not send", { skip: !FORK }, async () => {
  await rpcCall(FORK!, "anvil_setBalance", [ACCOUNT.address, "0x1"]);
  const head = Number(await rpcCall(FORK!, "eth_blockNumber"));
  const s = liveSetup(FORK!, { KEEPER_START_BLOCK: String(Math.max(1, head - 20)), KEEPER_MIN_BALANCE_WEI: "500000000000000" });
  const report = await runOnce({ rpc: s.rpc, config: s.config, adapter: new AutoDividendAdapter(s.config), executor: s.executor });
  assert.match(report.aborted ?? "", /below reserve/);
  assert.equal(reportHasFailure(report), true);
  await rpcCall(FORK!, "anvil_setBalance", [ACCOUNT.address, "0x" + (10n ** 18n).toString(16)]);
});

test("fork: a replaced stuck transaction unblocks the next keeper run", { skip: !FORK }, async () => {
  await rpcCall(FORK!, "anvil_setBalance", [ACCOUNT.address, "0x" + (10n ** 18n).toString(16)]);
  await rpcCall(FORK!, "anvil_setAutomine", [false]);
  const nonce = Number(await rpcCall(FORK!, "eth_getTransactionCount", [ACCOUNT.address, "latest"]));
  const gasPrice = BigInt(String(await rpcCall(FORK!, "eth_gasPrice")));
  const raw = await ACCOUNT.signTransaction({
    chainId: 196,
    type: "legacy",
    to: ACCOUNT.address,
    value: 0n,
    nonce,
    gas: 21_000n,
    gasPrice,
  });
  await rpcCall(FORK!, "eth_sendRawTransaction", [raw]);
  const pending = Number(await rpcCall(FORK!, "eth_getTransactionCount", [ACCOUNT.address, "pending"]));
  assert.ok(pending > nonce);

  const head = Number(await rpcCall(FORK!, "eth_blockNumber"));
  const s = liveSetup(FORK!, { KEEPER_START_BLOCK: String(Math.max(1, head - 5)), KEEPER_TX_TIMEOUT_MS: "200" });
  const blocked = await runOnce({ rpc: s.rpc, config: s.config, adapter: new AutoDividendAdapter(s.config), executor: s.executor });
  assert.equal(reportHasFailure(blocked), true);
  assert.match(blocked.errors.join(), /earlier transaction/);

  const replacement = await ACCOUNT.signTransaction({
    chainId: 196,
    type: "legacy",
    to: ACCOUNT.address,
    value: 1n,
    nonce,
    gas: 21_000n,
    gasPrice: gasPrice * 2n,
  });
  await rpcCall(FORK!, "eth_sendRawTransaction", [replacement]);
  await rpcCall(FORK!, "evm_mine");
  await rpcCall(FORK!, "anvil_setAutomine", [true]);
  const mined = Number(await rpcCall(FORK!, "eth_getTransactionCount", [ACCOUNT.address, "latest"]));
  assert.equal(mined, nonce + 1);
  assert.equal(parseTransaction(replacement).nonce, nonce);

  const s2 = liveSetup(FORK!, { KEEPER_START_BLOCK: String(Math.max(1, head - 5)), KEEPER_STATE_PATH: s.statePath });
  const after = await runOnce({ rpc: s2.rpc, config: s2.config, adapter: new AutoDividendAdapter(s2.config), executor: s2.executor });
  assert.equal(after.errors.some((e) => /earlier transaction/.test(e)), false);
});
