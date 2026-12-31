import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeLog, type IndexedEvent } from "../src/decode.js";
import { applyEvents, createEmptyState, rollbackAbove } from "../src/state.js";
import { loadState, saveState } from "../src/store.js";
import { loadConfig, START_BLOCK } from "../src/config.js";
import { effectiveStartBlock } from "../src/suites.js";
import { mainnetLogs } from "./helpers.js";

function decodedFixture(): IndexedEvent[] {
  return mainnetLogs().map((l) => decodeLog(l).event!);
}

test("derives the six live tokens with LP locks, quotes and tax settings", () => {
  const state = createEmptyState(196, START_BLOCK);
  assert.equal(applyEvents(state, decodedFixture()), 71);
  assert.deepEqual(
    state.tokens.map((t) => t.symbol),
    ["OKTEST", "OKTEST2", "OKTAX1", "OKTAX2", "OKRECIP", "OKTAX3"],
  );
  assert.deepEqual(
    state.tokens.map((t) => t.extraTaxBps),
    [0, 0, 100, 200, 0, 300],
  );
  assert.ok(state.tokens.every((t) => t.lpLocked));
  assert.equal(state.stats.lpLockedCount, 6);
  assert.deepEqual(state.stats.warnings, []);
  assert.equal(state.stats.allowedQuoteCount, 32);
  // Matches deployments/xlayer-196-live-tests.json after.feeRouter.totalFeesCollectedWei.
  assert.equal(state.stats.feeRoutedOkbWei, "1137310470743861");
  assert.equal(
    BigInt(state.stats.creatorShareOkbWei) + BigInt(state.stats.treasuryShareOkbWei) + BigInt(state.stats.buybackShareOkbWei),
    BigInt(state.stats.feeRoutedOkbWei),
  );
});

test("applying the same events twice does not duplicate them", () => {
  const state = createEmptyState(196, START_BLOCK);
  const events = decodedFixture();
  applyEvents(state, events);
  assert.equal(applyEvents(state, events), 0);
  assert.equal(state.events.length, 71);
  assert.equal(state.tokens.length, 6);
});

test("rollbackAbove removes later events and rebuilds derived records", () => {
  const state = createEmptyState(196, START_BLOCK);
  applyEvents(state, decodedFixture());
  const removed = rollbackAbove(state, 79_646_762);
  assert.ok(removed > 0);
  assert.ok(state.events.every((e) => e.blockNumber <= 79_646_762));
  assert.deepEqual(state.tokens.map((t) => t.symbol), ["OKTEST"]);
  assert.equal(state.stats.tokenCount, 1);
});

test("state survives a JSON round trip through the checkpoint store", async () => {
  const dir = await mkdtemp(join(tmpdir(), "okpad-indexer-"));
  const path = join(dir, "nested", "state.json");
  assert.equal(await loadState(path), null);
  const state = createEmptyState(196, START_BLOCK);
  applyEvents(state, decodedFixture());
  state.cursor = { lastBlock: 79_684_396, lastBlockHash: "0xabc", updatedAt: "2026-12-28T00:00:00.000Z" };
  await saveState(path, state);
  const loaded = await loadState(path);
  assert.deepEqual(loaded, state);
  const raw = JSON.parse(await readFile(path, "utf8"));
  assert.ok(Array.isArray(raw.tokens) && Array.isArray(raw.events) && typeof raw.stats === "object");
});

test("rejects corrupt or unsupported checkpoint files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "okpad-indexer-"));
  const path = join(dir, "state.json");
  await writeFile(path, JSON.stringify({ version: 99, cursor: {}, events: [] }));
  await assert.rejects(loadState(path), /Unsupported state version/);
});

test("config reads environment overrides and validates them", () => {
  const defaults = loadConfig({});
  // The default start block reaches back to the earliest known suite (V1.5), which is START_BLOCK
  // before the V1.6 switch and the V1.5 deployment block after it.
  assert.equal(defaults.startBlock, effectiveStartBlock(START_BLOCK));
  assert.ok(defaults.startBlock <= START_BLOCK);
  assert.equal(defaults.chunkSize, 100n);
  assert.deepEqual(defaults.rpcUrls, ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"]);
  const custom = loadConfig({ XLAYER_RPC_URLS: "https://a.example, https://b.example", INDEXER_CHUNK_SIZE: "50" });
  assert.deepEqual(custom.rpcUrls, ["https://a.example", "https://b.example"]);
  assert.equal(custom.chunkSize, 50n);
  assert.throws(() => loadConfig({ INDEXER_CHUNK_SIZE: "abc" }), /Invalid INDEXER_CHUNK_SIZE/);
});
