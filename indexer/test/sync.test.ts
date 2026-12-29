import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { loadState } from "../src/store.js";
import { syncOnce } from "../src/sync.js";
import { blockHash, fakeFetch, mainnetLogs } from "./helpers.js";

const A = "https://rpc-a.example";
const B = "https://rpc-b.example";

async function tempState(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), "okpad-indexer-sync-")), "state.json");
}

test("syncOnce indexes fixture logs, checkpoints, and resumes without duplicates", async () => {
  const statePath = await tempState();
  const config = { ...loadConfig({ INDEXER_START_BLOCK: "79646597" }), statePath };
  const chain = { head: 79_684_400, logs: mainnetLogs() };
  const first = fakeFetch(chain);
  const client = new RpcClient({ urls: [A, B], fetchFn: first.fetchFn, sleep: async () => {} });
  const run1 = await syncOnce({ config, client });
  assert.equal(run1.summary.resumed, false);
  assert.equal(run1.summary.fromBlock, 79_646_597);
  assert.equal(run1.summary.toBlock, 79_684_398);
  assert.equal(run1.state.tokens.length, 6);
  assert.equal(run1.state.events.length, 71);
  assert.equal(run1.state.cursor.lastBlock, 79_684_398);

  const stored = await loadState(statePath);
  assert.equal(stored?.cursor.lastBlock, 79_684_398);

  const second = fakeFetch({ ...chain, head: 79_684_650 });
  const client2 = new RpcClient({ urls: [A, B], fetchFn: second.fetchFn, sleep: async () => {} });
  const run2 = await syncOnce({ config, client: client2 });
  assert.equal(run2.summary.resumed, true);
  assert.equal(run2.summary.fromBlock, 79_684_399);
  assert.equal(run2.summary.newEvents, 0);
  assert.equal(run2.state.events.length, 71);
  assert.equal(run2.state.tokens.length, 6);
  const logCalls = second.calls.filter((c) => c.method === "eth_getLogs");
  assert.equal(logCalls.length, 3);
});

test("syncOnce fails over when the primary RPC is unavailable", async () => {
  const statePath = await tempState();
  const config = { ...loadConfig({ INDEXER_START_BLOCK: "79646597" }), statePath };
  const { fetchFn } = fakeFetch({ head: 79_647_000, logs: mainnetLogs(), downUrls: [A] });
  const client = new RpcClient({ urls: [A, B], fetchFn, sleep: async () => {} });
  const { state } = await syncOnce({ config, client });
  assert.ok(client.stats.failovers >= 1);
  assert.equal(state.tokens[0]?.symbol, "OKTEST");
});

test("syncOnce rejects an RPC on the wrong chain", async () => {
  const statePath = await tempState();
  const config = { ...loadConfig({ INDEXER_START_BLOCK: "79646597" }), statePath };
  const { fetchFn } = fakeFetch({ head: 100, logs: [], chainId: 1 });
  const client = new RpcClient({ urls: [A], fetchFn, sleep: async () => {} });
  await assert.rejects(syncOnce({ config, client }), /chain id 1, expected 196/);
});

test("syncOnce rolls back and rescans after a reorg at the cursor", async () => {
  const statePath = await tempState();
  const config = { ...loadConfig({ INDEXER_START_BLOCK: "79646597" }), statePath };
  const logs = mainnetLogs();
  const first = fakeFetch({ head: 79_684_400, logs });
  await syncOnce({ config, client: new RpcClient({ urls: [A], fetchFn: first.fetchFn, sleep: async () => {} }) });

  const overrides = new Map<number, string>();
  for (let n = 79_684_370; n <= 79_684_700; n++) overrides.set(n, blockHash(n, "b"));
  const second = fakeFetch({ head: 79_684_700, logs, hashOverrides: overrides });
  const run = await syncOnce({
    config,
    client: new RpcClient({ urls: [A], fetchFn: second.fetchFn, sleep: async () => {} }),
  });
  assert.equal(run.summary.reorgRollbackBlocks, 20);
  assert.equal(run.summary.fromBlock, 79_684_379);
  assert.equal(run.state.events.length, 71);
  assert.equal(run.state.tokens.length, 6);
  assert.equal(run.state.cursor.lastBlock, 79_684_698);
});

test("reset ignores the stored checkpoint", async () => {
  const statePath = await tempState();
  const config = { ...loadConfig({ INDEXER_START_BLOCK: "79646597" }), statePath };
  const { fetchFn } = fakeFetch({ head: 79_647_000, logs: mainnetLogs() });
  const client = new RpcClient({ urls: [A], fetchFn, sleep: async () => {} });
  await syncOnce({ config, client });
  const run = await syncOnce({ config, client, reset: true });
  assert.equal(run.summary.resumed, false);
  assert.equal(run.summary.fromBlock, 79_646_597);
  assert.equal(run.state.events.length, run.state.stats.eventCount);
});
