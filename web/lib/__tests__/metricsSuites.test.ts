/** After the site moves to newer contracts, activity on the earlier ones still counts, once. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { FakeChain } from "./helpers/fakeChain.ts";

const NEW = {
  factory: "0x1600000000000000000000000000000000000001",
  feeRouter: "0x1600000000000000000000000000000000000002",
} as const;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = NEW.factory;
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = NEW.feeRouter;
process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS = "0x1600000000000000000000000000000000000003";
process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS = "0x1600000000000000000000000000000000000004";
process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS = "0x1600000000000000000000000000000000000005";
process.env.NEXT_PUBLIC_DEPLOY_BLOCK = "85000000";
process.env.METRICS_LOG_CHUNK_SIZE = "100000000";
register("../../scripts/react-test-loader.mjs", import.meta.url);

const { V1_5_SUITE: OLD, CURRENT_SUITE } = await import("../suites.ts");
const service = await import("../metrics/service.ts");
const stores = await import("../metrics/checkpointStore.ts");
const { metricsV3PoolAbi } = await import("../metrics/abis.ts");
const { partialText } = (await import("../../components/analytics/AnalyticsView.tsx" as string)) as { partialText: (coverage: object) => string };

const CREATOR = "0x00000000000000000000000000000000000000c1" as const;
const OLD_TOKEN = "0x0000000000000000000000000000000000000501" as const;
const NEW_TOKEN = "0x0000000000000000000000000000000000000601" as const;
const OLD_POOL = "0x0000000000000000000000000000000000000502" as const;
const NEW_POOL = "0x0000000000000000000000000000000000000602" as const;
const NOW = Math.floor(Date.now() / 1000);
const E = 10n ** 18n;

function swap(pool: Address, okb: bigint) {
  return {
    address: pool,
    topics: encodeEventTopics({ abi: metricsV3PoolAbi, eventName: "Swap", args: { sender: CREATOR, recipient: CREATOR } }) as Hex[],
    data: encodeAbiParameters(
      [{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }],
      [-5n, okb, 1n, 1n, 0],
    ),
  };
}

function freshChain() {
  const chain = new FakeChain([
    { factory: NEW.factory, feeRouter: NEW.feeRouter, creatorFees: 0n, quoteFees: {}, tokens: [{ address: NEW_TOKEN, pool: NEW_POOL, creator: CREATOR, symbol: "NEW", createdAt: BigInt(NOW - 60) }] },
    { factory: OLD.factory, feeRouter: OLD.feeRouter, creatorFees: 0n, quoteFees: {}, tokens: [{ address: OLD_TOKEN, pool: OLD_POOL, creator: CREATOR, symbol: "OLD", createdAt: BigInt(NOW - 3 * 86_400) }] },
  ]);
  // In the same place of the same transaction, so mixing the two histories up would drop one of each.
  chain.addFeeRouted(NEW.feeRouter, NEW_TOKEN, CREATOR, 2n * E);
  chain.addFeeRouted(OLD.feeRouter, OLD_TOKEN, CREATOR, 5n * E);
  chain.logs.push(swap(NEW_POOL, 20n * E), swap(OLD_POOL, 50n * E));
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const call = init?.body ? (JSON.parse(init.body) as { method?: string; id?: number }) : {};
    if (call.method === "eth_getBlockByNumber") return Response.json({ jsonrpc: "2.0", id: call.id, result: { timestamp: "0x" + (NOW - 30).toString(16) } });
    return chain.fetch(input, init);
  }) as typeof fetch;
  service.resetMetricsCaches();
  stores.setMetricsCheckpointStoreForTest(new stores.MemoryMetricsCheckpointStore());
  return chain;
}
const okbFees = (metrics: { byAsset: { symbol: string; fees: string }[] }) => metrics.byAsset.find((row) => row.symbol === "OKB")?.fees;

test("launches, trades and fees of both sets of contracts are counted, and a second read counts nothing twice", async () => {
  freshChain();
  for (let read = 0; read < 2; read += 1) {
    const metrics = await service.buildLiveMetrics("mainnet");
    assert.equal(metrics.totals.launches, 2);
    assert.equal(metrics.totals.trades, 2);
    assert.equal(okbFees(metrics), "7");
    assert.equal(metrics.last24h.launches, 1);
    assert.deepEqual([metrics.coverage.complete, metrics.coverage.missingContracts, metrics.coverage.note], [true, [], null]);
    assert.equal(metrics.coverage.deployBlock, OLD.deployBlock.toString());
  }
});

for (const [name, down, left] of [["earlier", OLD, "2"], ["current", CURRENT_SUITE, "5"]] as const) {
  test(`when the ${name} contracts don't answer, the totals say they are left out`, async () => {
    const chain = freshChain();
    chain.down.add(down.factory.toLowerCase());
    const metrics = await service.buildLiveMetrics("mainnet");
    assert.equal(metrics.totals.launches, 1);
    assert.equal(okbFees(metrics), left);
    assert.equal(metrics.coverage.complete, false);
    assert.deepEqual(metrics.coverage.missingContracts, [`${down.label} contracts`]);
    assert.match(partialText(metrics.coverage), new RegExp(`${down.label} contracts couldn't be read`));
    assert.doesNotMatch(partialText(metrics.coverage), /Still counting/);
  });
}

test("a factory that answers without its launch count is unread, not empty", async () => {
  const chain = freshChain();
  const call = (chain as unknown as { call: (target: string, data: Hex) => Hex | null }).call.bind(chain);
  (chain as unknown as { call: unknown }).call = (target: string, data: Hex) => (target === OLD.factory.toLowerCase() ? null : call(target, data));
  const metrics = await service.buildLiveMetrics("mainnet");
  assert.deepEqual(metrics.coverage.missingContracts, ["V1.5 contracts"]);
});

test("a launch whose details fail makes the totals incomplete", async () => {
  const chain = freshChain();
  const call = (chain as unknown as { call: (target: string, data: Hex) => Hex | null }).call.bind(chain);
  // getTokenInfo of the older token only
  (chain as unknown as { call: unknown }).call = (target: string, data: Hex) => (data.length === 74 && data.endsWith(OLD_TOKEN.slice(2)) && target === OLD.factory.toLowerCase() ? null : call(target, data));
  const { coverage, totals } = await service.buildLiveMetrics("mainnet");
  assert.deepEqual([totals.launches, coverage.complete, coverage.unreadTokens], [1, false, 1]);
  assert.match(partialText(coverage), /One launch couldn't be read/);
});

test("nothing readable at all is an error, not zeros", async () => {
  const chain = freshChain();
  chain.down.add(OLD.factory.toLowerCase());
  chain.down.add(NEW.factory);
  await assert.rejects(service.buildLiveMetrics("mainnet"));
});

test("full figures from a moment ago are kept while one set of contracts doesn't answer", async (t) => {
  const chain = freshChain();
  const full = await service.getMetrics("mainnet");
  assert.equal(full.totals.launches, 2);
  const real = Date.now;
  t.after(() => void (Date.now = real));
  chain.down.add(OLD.factory.toLowerCase());
  Date.now = () => real() + 4 * 60_000;
  assert.equal((await service.getMetrics("mainnet")).totals.launches, 2);
  Date.now = () => real() + 40 * 60_000;
  const later = await service.getMetrics("mainnet");
  assert.deepEqual([later.totals.launches, later.coverage.missingContracts], [1, ["V1.5 contracts"]]);
});

const checkpoint = (scopeKey: string, newestScanned: bigint) => ({
  version: 1 as const, scopeKey, oldestScanned: 1n, newestScanned, completeHistory: true,
  feeRouted: [], swaps: [], buybacks: [], launchFeeUpdates: [], dividendEvents: [], swapRollups: [], savedAtMs: 1,
});

test("the published file holds a history per set of contracts, and one written before the switch still counts", async () => {
  const [newScope, oldScope] = [service.metricsScopeKey("mainnet"), service.metricsScopeKey("mainnet", OLD)];
  assert.notEqual(newScope, oldScope);
  const file = stores.serializeCheckpoints([checkpoint(newScope, 9n), checkpoint(oldScope, 7n)]);
  let downloads = 0;
  const store = (body: string) =>
    new stores.PublishedSnapshotMetricsStore({ url: "https://example.com/m.json", fetchFn: (async () => ((downloads += 1), new Response(body))) as typeof fetch });
  const both = store(file);
  const [a, b] = await Promise.all([both.load(newScope), both.load(oldScope)]);
  assert.deepEqual([a?.newestScanned, b?.newestScanned, downloads], [9n, 7n, 1]);
  const before = store(stores.serializeCheckpoints([checkpoint(oldScope, 5n)]));
  assert.equal((await before.load(oldScope))?.newestScanned, 5n);
  assert.equal(await before.load(newScope), null);
  assert.equal(stores.deserializeCheckpoint("null", newScope), null);
});

test("the snapshot job writes both histories and keeps an old one it cannot extend", async (t) => {
  const chain = freshChain();
  chain.down.add(OLD.factory.toLowerCase());
  const dir = mkdtempSync(path.join(tmpdir(), "okpad-snapshot-"));
  const file = path.join(dir, "mainnet.json");
  const [newScope, oldScope] = [service.metricsScopeKey("mainnet"), service.metricsScopeKey("mainnet", OLD)];
  writeFileSync(file, stores.serializeCheckpoints([checkpoint(oldScope, 80_000_000n)]));
  const argv = process.argv;
  t.after(() => void (process.argv = argv));
  process.argv = ["node", "metrics-snapshot.mjs", "--in", file, "--out", file, "--budget", "4000"];
  await import("../../scripts/metrics-snapshot.mjs" as string);
  const written = readFileSync(file, "utf8");
  assert.equal(stores.deserializeCheckpoint(written, oldScope)?.newestScanned, 80_000_000n);
  const current = stores.deserializeCheckpoint(written, newScope);
  assert.deepEqual([current?.completeHistory, current?.feeRouted.length, current?.swaps.length], [true, 1, 1]);
});
