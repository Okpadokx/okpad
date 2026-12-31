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
 * The file holds one history per set of contracts, so V1.5 activity stays counted after the site moves
 * on to newer contracts. If a scan cannot make progress, the previous history of those contracts is kept, so a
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
  serializeCheckpoints,
  setMetricsCheckpointStoreForTest,
} = await import("../lib/metrics/checkpointStore.ts");
const { ALL_SUITES } = await import("../lib/suites.ts");

const chainKey = "mainnet";
const store = new MemoryMetricsCheckpointStore();
setMetricsCheckpointStoreForTest(store);

const inFile = fs.existsSync(inPath) ? fs.readFileSync(inPath, "utf8") : null;
const client = new MetricsRpcClient({ urls: metricsRpcUrlsFor(chainKey) });
const span = (cp) => (cp && cp.oldestScanned <= cp.newestScanned ? cp.newestScanned - cp.oldestScanned : -1n);

/** Scans one set of contracts further. Returns its previous history when nothing better came out. */
async function advance(suite) {
  const scopeKey = metricsScopeKey(chainKey, suite);
  const previous = inFile ? deserializeCheckpoint(inFile, scopeKey) : null;
  if (previous) {
    await store.save(previous);
    console.log(suite.label + ": loaded blocks " + previous.oldestScanned + "-" + previous.newestScanned + ", complete=" + previous.completeHistory);
  } else {
    console.log(suite.label + ": no previous history; building from the deploy block.");
  }
  let state;
  try {
    state = await readOnChainProtocolState(client, chainKey, { includeHiddenTokens: true, suite });
    await syncProtocolEvents(client, chainKey, state, Math.floor(budgetMs / ALL_SUITES.length), { concurrency: 4, suite });
  } catch (error) {
    // With one set of contracts there is nothing else to save, so the job fails as it always did.
    if (ALL_SUITES.length === 1) throw error;
    console.log(suite.label + ": could not be read; keeping the previous history. " + (error instanceof Error ? error.message : error));
    return { suite, checkpoint: previous, failed: true };
  }
  const next = await store.load(scopeKey);
  if (!next || (previous && span(next) < span(previous))) {
    console.log(suite.label + ": no progress; keeping the previous history.");
    return { suite, checkpoint: previous };
  }
  return { suite, checkpoint: compact(next, state.latestTimestamp) };
}

/** Rolls raw swaps older than the retention window into per-day, per-token totals. */
function compact(next, latestTimestamp) {
  const cutoff = latestTimestamp - RAW_SWAP_RETENTION_SEC;
  const rollups = new Map();
  for (const r of next.swapRollups ?? []) {
    rollups.set(r.date + "|" + r.token.toLowerCase() + "|" + r.quote.toLowerCase(), { ...r });
  }
  const swaps = [];
  for (const [uid, swap] of next.swaps) {
    if (!(swap.timestamp > 0 && swap.timestamp < cutoff)) {
      swaps.push([uid, swap]);
      continue;
    }
    const date = new Date(swap.timestamp * 1000).toISOString().slice(0, 10);
    const key = date + "|" + swap.token.toLowerCase() + "|" + swap.quote.toLowerCase();
    const row = rollups.get(key) ?? { date, token: swap.token.toLowerCase(), quote: swap.quote.toLowerCase(), quoteVolume: 0n, trades: 0 };
    row.quoteVolume += swap.quoteVolume;
    row.trades += 1;
    rollups.set(key, row);
  }
  return {
    ...next,
    swaps,
    // Dividend events are not used by the metrics aggregation (pool totals are read on-chain).
    dividendEvents: [],
    swapRollups: [...rollups.values()].sort((a, b) =>
      a.date === b.date ? (a.token + a.quote).localeCompare(b.token + b.quote) : a.date.localeCompare(b.date),
    ),
    savedAtMs: Date.now(),
  };
}

const results = [];
for (const suite of ALL_SUITES) results.push(await advance(suite));
if (results.every((row) => row.failed)) throw new Error("None of the contracts could be read");
const checkpoints = results.flatMap((row) => (row.checkpoint ? [row.checkpoint] : []));
if (checkpoints.length === 0) {
  console.log("No checkpoint produced; nothing to write.");
  process.exit(0);
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const serialized = serializeCheckpoints(checkpoints);
fs.writeFileSync(outPath, serialized + "\n");
for (const { suite, checkpoint } of results) {
  if (!checkpoint) continue;
  console.log(
    JSON.stringify({
      contracts: suite.label,
      deployBlock: suite.deployBlock.toString(),
      scannedFrom: checkpoint.oldestScanned.toString(),
      scannedTo: checkpoint.newestScanned.toString(),
      completeHistory: checkpoint.completeHistory,
      feeEvents: checkpoint.feeRouted.length,
      rawSwaps: checkpoint.swaps.length,
      rollupRows: checkpoint.swapRollups.length,
      buybacks: checkpoint.buybacks.length,
    }),
  );
}
console.log("Wrote " + (serialized.length + 1) + " bytes.");
