#!/usr/bin/env node
/**
 * Builds the compact OKPad metrics history snapshot.
 *
 * Run by .github/workflows/metrics-snapshot.yml on a schedule. The result is committed to the
 * metrics-data branch and read by /api/metrics, which tops it up with recent blocks.
 * No paid storage is required.
 *
 * Usage (from web/):
 *   node --experimental-strip-types scripts/metrics-snapshot.mjs --in <previous.json> --out <next.json>
 *
 * If the chain scan cannot make progress, the previous snapshot is left untouched, so a
 * transient RPC failure never replaces good history with partial history.
 */
import fs from "node:fs";
import path from "node:path";

const RAW_SWAP_RETENTION_SEC = 3 * 86_400;

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const inPath = path.resolve(arg("--in", "metrics-snapshot.json"));
const outPath = path.resolve(arg("--out", inPath));
const budgetMs = Number(arg("--budget", "600000"));

process.env.METRICS_SNAPSHOT_URL = "off";

const { readOnChainProtocolState, syncProtocolEvents, metricsScopeKey } = await import("../lib/metrics/service.ts");
const { MetricsRpcClient, metricsRpcUrlsFor } = await import("../lib/metrics/rpcClient.ts");
const {
  MemoryMetricsCheckpointStore,
  deserializeCheckpoint,
  serializeCheckpoint,
  setMetricsCheckpointStoreForTest,
} = await import("../lib/metrics/checkpointStore.ts");
const { DEPLOY_BLOCK } = await import("../lib/config.ts");

const chainKey = "mainnet";
const scopeKey = metricsScopeKey(chainKey);
const store = new MemoryMetricsCheckpointStore();
setMetricsCheckpointStoreForTest(store);

let previous = null;
if (fs.existsSync(inPath)) {
  previous = deserializeCheckpoint(fs.readFileSync(inPath, "utf8"), scopeKey);
  if (previous) {
    await store.save(previous);
    console.log("Loaded previous snapshot: blocks " + previous.oldestScanned + "-" + previous.newestScanned + ", complete=" + previous.completeHistory);
  } else {
    console.log("Previous snapshot missing or for a different deployment scope; rebuilding from the deploy block.");
  }
}

const client = new MetricsRpcClient({ urls: metricsRpcUrlsFor(chainKey) });
const state = await readOnChainProtocolState(client, chainKey, { includeHiddenTokens: true });
await syncProtocolEvents(client, chainKey, state, budgetMs, {
  includeHiddenTokens: true,
  concurrency: 4,
});
const next = await store.load(scopeKey);

if (!next) {
  console.log("No checkpoint produced; nothing to write.");
  process.exit(0);
}

const span = (cp) => (cp && cp.oldestScanned <= cp.newestScanned ? cp.newestScanned - cp.oldestScanned : -1n);
if (previous && span(next) < span(previous)) {
  console.log("New scan covers fewer blocks than the previous snapshot; keeping the previous snapshot.");
  process.exit(0);
}

// Compact: roll raw swaps older than the retention window into per-day, per-token totals.
const cutoff = state.latestTimestamp - RAW_SWAP_RETENTION_SEC;
const rollups = new Map();
for (const r of next.swapRollups ?? []) {
  rollups.set(r.date + "|" + r.token.toLowerCase() + "|" + r.quote.toLowerCase(), { ...r });
}
const keptSwaps = [];
let rolled = 0;
for (const [uid, swap] of next.swaps) {
  if (swap.timestamp > 0 && swap.timestamp < cutoff) {
    const date = new Date(swap.timestamp * 1000).toISOString().slice(0, 10);
    const key = date + "|" + swap.token.toLowerCase() + "|" + swap.quote.toLowerCase();
    const row = rollups.get(key) ?? {
      date,
      token: swap.token.toLowerCase(),
      quote: swap.quote.toLowerCase(),
      quoteVolume: 0n,
      trades: 0,
    };
    row.quoteVolume += swap.quoteVolume;
    row.trades += 1;
    rollups.set(key, row);
    rolled++;
  } else {
    keptSwaps.push([uid, swap]);
  }
}

const compact = {
  ...next,
  swaps: keptSwaps,
  // Dividend events are not used by the metrics aggregation (pool totals are read on-chain).
  dividendEvents: [],
  swapRollups: [...rollups.values()].sort((a, b) =>
    a.date === b.date ? (a.token + a.quote).localeCompare(b.token + b.quote) : a.date.localeCompare(b.date),
  ),
  savedAtMs: Date.now(),
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const serialized = serializeCheckpoint(compact);
fs.writeFileSync(outPath, serialized + "\n");
console.log(
  JSON.stringify({
    deployBlock: DEPLOY_BLOCK.toString(),
    scannedFrom: compact.oldestScanned.toString(),
    scannedTo: compact.newestScanned.toString(),
    latestBlock: state.latestBlock.toString(),
    completeHistory: compact.completeHistory,
    feeEvents: compact.feeRouted.length,
    rawSwaps: keptSwaps.length,
    rolledSwaps: rolled,
    rollupRows: compact.swapRollups.length,
    buybacks: compact.buybacks.length,
    bytes: serialized.length + 1,
  }),
);
