// Extended @okpad/indexer tests: event log decoding, 100-block eth_getLogs chunking,
// and state aggregation. Uses captured mainnet logs and an in-memory fake RPC only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeEventTopics, encodeAbiParameters, toEventSelector } from "viem";
import { decodeLog, compareEvents, type IndexedEvent } from "../src/decode.js";
import { scanLogs, compareLogs } from "../src/scanner.js";
import { RpcClient, type RpcLog } from "../src/rpc.js";
import { applyEvents, createEmptyState, rollbackAbove, rebuildDerived } from "../src/state.js";
import {
  CONTRACTS,
  CONTRACT_BY_ADDRESS,
  DEFAULT_CHUNK_SIZE,
  START_BLOCK,
  CHAIN_ID,
  WOKB,
} from "../src/config.js";
import {
  EVENTS_BY_CONTRACT,
  directLaunchFactoryEvents,
  feeRouterEvents,
  lpLockerEvents,
  taxRouterEvents,
  holderDividendFactoryEvents,
} from "../src/eventAbis.js";
import { mainnetLogs, fakeFetch } from "./helpers.js";

const START = Number(START_BLOCK);

function decodedFixture(): IndexedEvent[] {
  return mainnetLogs()
    .map((l) => decodeLog(l).event)
    .filter((e): e is IndexedEvent => e !== null);
}

let seq = 0;
function synth(
  contract: IndexedEvent["contract"],
  eventName: string,
  args: IndexedEvent["args"],
  blockNumber: number,
  logIndex = 0,
): IndexedEvent {
  seq++;
  const tx = "0x" + seq.toString(16).padStart(64, "0");
  return {
    id: tx + "-" + logIndex,
    contract,
    address: CONTRACTS[contract],
    eventName,
    blockNumber,
    blockHash: "0x" + "aa" + blockNumber.toString(16).padStart(62, "0"),
    transactionHash: tx,
    transactionIndex: 0,
    logIndex,
    args,
  };
}

const TOKEN_A = "0x00000000000000000000000000000000000000a1";
const TOKEN_B = "0x00000000000000000000000000000000000000b2";
const CREATOR = "0xf9ca8656f11e9f867363fd42a737c6837244ba1a";
const USDC = "0xb6ceceab302e2e4948951ee7843fc24e92933061";

function launched(token: string, symbol: string, block: number, logIndex = 1): IndexedEvent {
  return synth(
    "DirectLaunchFactory",
    "TokenLaunched",
    {
      token,
      creator: CREATOR,
      feeRecipient: CREATOR,
      pool: "0x00000000000000000000000000000000000000c3",
      positionId: "100",
      startingMcOkb: "32000000000000000000",
      name: symbol + " Token",
      symbol,
      metadataURI: "",
    },
    block,
    logIndex,
  );
}

test("indexer config targets X Layer 196 and defaults to the 100-block public RPC chunk", () => {
  assert.equal(CHAIN_ID, 196);
  assert.equal(DEFAULT_CHUNK_SIZE, 100n);
  assert.equal(START_BLOCK, 79_879_987n);
  assert.equal(Object.keys(CONTRACTS).length, 5);
  for (const [name, address] of Object.entries(CONTRACTS)) {
    assert.equal(CONTRACT_BY_ADDRESS.get(address), name);
    assert.equal(address, address.toLowerCase());
  }
});

test("every captured mainnet log from an indexed contract decodes to a known event", () => {
  const logs = mainnetLogs();
  assert.equal(logs.length, 71);
  const events = decodedFixture();
  assert.equal(events.length, logs.length);
  for (const e of events) {
    const abi = EVENTS_BY_CONTRACT[e.contract] as readonly { type: string; name?: string }[];
    assert.ok(abi.some((x) => x.type === "event" && x.name === e.eventName), e.contract + "." + e.eventName);
    assert.equal(e.id, e.transactionHash + "-" + e.logIndex);
    assert.equal(e.address, e.address.toLowerCase());
    for (const v of Object.values(e.args)) {
      if (typeof v === "string" && v.startsWith("0x") && v.length === 42) assert.equal(v, v.toLowerCase());
    }
  }
  const names = new Set(events.map((e) => e.eventName));
  for (const n of ["TokenLaunched", "PositionLocked", "FeeRouted"]) assert.ok(names.has(n), "fixture includes " + n);
});

test("decodes a synthetic log for every indexed event signature", () => {
  const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");
  const cases: [keyof typeof CONTRACTS, readonly unknown[], string, Record<string, unknown>][] = [
    ["DirectLaunchFactory", directLaunchFactoryEvents, "QuoteConfigured", { quote: addr(1), allowed: true, decimals: 6, preset0: 1n, preset1: 2n, preset2: 3n }],
    ["DirectLaunchFactory", directLaunchFactoryEvents, "QuotedLaunch", { token: addr(2), quote: addr(3), startingMc: 5n, extraTaxBps: 100 }],
    ["DirectLaunchFactory", directLaunchFactoryEvents, "InitialBuy", { token: addr(2), buyer: addr(4), okbIn: 7n, tokensOut: 8n }],
    ["DirectLaunchFactory", directLaunchFactoryEvents, "InitialQuoteBuy", { token: addr(2), buyer: addr(4), quoteIn: 9n, tokensOut: 10n }],
    ["DirectLaunchFactory", directLaunchFactoryEvents, "LaunchFeeUpdated", { launchFeeOKB: 11n }],
    ["FeeRouter", feeRouterEvents, "QuoteFeeRouted", { token: addr(2), quote: addr(3), feeRecipient: addr(4), totalFee: 100n, creatorShare: 70n, treasuryShare: 10n, buybackShare: 20n }],
    ["FeeRouter", feeRouterEvents, "CreatorFeesClaimed", { recipient: addr(4), amount: 12n }],
    ["FeeRouter", feeRouterEvents, "BuybackAccumulated", { amount: 13n, pendingBuybackOKB: 14n }],
    ["FeeRouter", feeRouterEvents, "MainTokenLocked", { token: addr(5) }],
    ["LpLocker", lpLockerEvents, "PositionLocked", { token: addr(2), tokenId: 97322n }],
    ["LpLocker", lpLockerEvents, "QuoteFeesCollected", { token: addr(2), quote: addr(3), quoteFees: 1n, tokenFees: 2n, routedQuote: 3n }],
    ["TaxRouter", taxRouterEvents, "TaxedBuy", { token: addr(2), buyer: addr(4), quoteIn: 100n, taxQuote: 3n, tokensOut: 50n }],
    ["TaxRouter", taxRouterEvents, "TaxedSell", { token: addr(2), seller: addr(4), tokensIn: 60n, taxQuote: 4n, quoteOut: 70n }],
    ["HolderDividendFactory", holderDividendFactoryEvents, "PoolDeployed", { launchToken: addr(2), pool: addr(6), v3Pool: addr(7), rewardAsset: addr(8) }],
  ];
  for (const [contract, abi, eventName, args] of cases) {
    const event = (abi as readonly { type: string; name?: string; inputs: readonly { name: string; type: string; indexed?: boolean }[] }[]).find(
      (e) => e.type === "event" && e.name === eventName,
    )!;
    assert.ok(event, eventName);
    const topics = (encodeEventTopics as unknown as (a: unknown) => string[])({ abi, eventName, args });
    const dataInputs = event.inputs.filter((i) => !i.indexed);
    const data = dataInputs.length
      ? encodeAbiParameters(dataInputs.map((i) => ({ type: i.type })), dataInputs.map((i) => args[i.name]) as never)
      : "0x";
    const log: RpcLog = {
      address: CONTRACTS[contract],
      blockHash: "0x" + "ab".repeat(32),
      blockNumber: "0x4bf5000",
      data,
      logIndex: "0x2",
      removed: false,
      topics: topics as string[],
      transactionHash: "0x" + "cd".repeat(32),
      transactionIndex: "0x1",
    };
    const out = decodeLog(log);
    assert.ok(out.event, contract + "." + eventName + " failed to decode: " + JSON.stringify(out));
    assert.equal(out.event!.eventName, eventName);
    assert.equal(out.event!.contract, contract);
    assert.equal(out.event!.logIndex, 2);
    for (const [k, v] of Object.entries(args)) {
      const got: unknown = out.event!.args[k];
      if (typeof v === "bigint") assert.equal(got, v.toString(), eventName + "." + k);
      else if (typeof v === "string") assert.equal(String(got).toLowerCase(), v.toLowerCase(), eventName + "." + k);
      else assert.equal(got, v, eventName + "." + k);
    }
  }
});

test("decoding flags unknown topics on indexed contracts and ignores foreign addresses", () => {
  const base = mainnetLogs()[0]!;
  const unknown = decodeLog({ ...base, address: CONTRACTS.TaxRouter, topics: ["0x" + "12".repeat(32)] });
  assert.equal(unknown.event, null);
  assert.equal(unknown.unknownTopic, "0x" + "12".repeat(32));

  const foreign = decodeLog({ ...base, address: "0x" + "99".repeat(20) });
  assert.equal(foreign.event, null);
  assert.equal(foreign.unknownTopic, undefined);

  const noTopics = decodeLog({ ...base, topics: [] });
  assert.equal(noTopics.event, null);
});

test("event topic0 values are unique within each contract ABI", () => {
  for (const [contract, abi] of Object.entries(EVENTS_BY_CONTRACT)) {
    const topics = (abi as readonly { type: string; name: string; inputs: readonly { type: string; indexed?: boolean }[] }[])
      .filter((e) => e.type === "event")
      .map((e) => toEventSelector(e.name + "(" + e.inputs.map((i) => i.type).join(",") + ")"));
    assert.equal(new Set(topics).size, topics.length, contract);
  }
});

test("compareEvents orders by block, then transaction index, then log index", () => {
  const mk = (b: number, t: number, l: number) => ({ ...launched(TOKEN_A, "A", b), transactionIndex: t, logIndex: l });
  const list = [mk(2, 0, 0), mk(1, 1, 0), mk(1, 0, 5), mk(1, 0, 1)];
  list.sort(compareEvents);
  assert.deepEqual(list.map((e) => [e.blockNumber, e.transactionIndex, e.logIndex]), [[1, 0, 1], [1, 0, 5], [1, 1, 0], [2, 0, 0]]);
});

const FIXTURE_START_BLOCK = 79_646_597n;

function client(fetchFn: unknown) {
  return new RpcClient({ urls: ["http://fake.local"], fetchFn: fetchFn as never, maxRetries: 1, timeoutMs: 5_000 });
}

test("scanner never requests more than 100 blocks per eth_getLogs call", async () => {
  const logs = mainnetLogs();
  const head = Math.max(...logs.map((l) => Number(BigInt(l.blockNumber)))) + 5;
  const { fetchFn, calls } = fakeFetch({ head, logs, maxRange: 100 });
  const ranges: [bigint, bigint][] = [];
  const result = await scanLogs(client(fetchFn), {
    fromBlock: FIXTURE_START_BLOCK,
    toBlock: BigInt(head),
    addresses: Object.values(CONTRACTS),
    chunkSize: DEFAULT_CHUNK_SIZE,
    onRange: ({ fromBlock, toBlock }) => {
      ranges.push([fromBlock, toBlock]);
    },
  });
  const logCalls = calls.filter((c) => c.method === "eth_getLogs");
  assert.ok(logCalls.length >= 13);
  for (const c of logCalls) {
    const f = c.params[0] as { fromBlock: string; toBlock: string };
    const span = BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n;
    assert.ok(span <= 100n, "range span " + span);
  }
  assert.equal(ranges[0]![0], FIXTURE_START_BLOCK);
  assert.equal(ranges[ranges.length - 1]![1], BigInt(head));
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i]![0], ranges[i - 1]![1] + 1n);
  assert.equal(result.logs.length, logs.length);
  assert.equal(result.rangeReductions, 0);
  const sorted = [...result.logs].sort(compareLogs);
  assert.deepEqual(result.logs, sorted);
});

test("scanner adapts down when configured above the 100-block limit, then still returns every log once", async () => {
  const logs = mainnetLogs();
  const head = Math.max(...logs.map((l) => Number(BigInt(l.blockNumber)))) + 5;
  const { fetchFn } = fakeFetch({ head, logs, maxRange: 100 });
  const result = await scanLogs(client(fetchFn), {
    fromBlock: FIXTURE_START_BLOCK,
    toBlock: BigInt(head),
    addresses: Object.values(CONTRACTS),
    chunkSize: 500n,
  });
  assert.ok(result.rangeReductions >= 1);
  assert.ok(result.finalChunkSize <= 125n);
  const ids = result.logs.map((l) => l.transactionHash + ":" + l.logIndex);
  assert.equal(new Set(ids).size, ids.length, "duplicate logs");
  assert.equal(result.logs.length, logs.length);
});

test("scanner handles a single-block range and an empty range", async () => {
  const { fetchFn } = fakeFetch({ head: START, logs: [], maxRange: 100 });
  const single = await scanLogs(client(fetchFn), { fromBlock: FIXTURE_START_BLOCK, toBlock: FIXTURE_START_BLOCK, addresses: Object.values(CONTRACTS), chunkSize: 100n });
  assert.equal(single.requests, 1);
  const empty = await scanLogs(client(fetchFn), { fromBlock: START_BLOCK + 1n, toBlock: FIXTURE_START_BLOCK, addresses: Object.values(CONTRACTS), chunkSize: 100n });
  assert.equal(empty.requests, 0);
  assert.deepEqual(empty.logs, []);
});

test("scanner drops removed logs (reorged out)", async () => {
  const logs = mainnetLogs();
  const removed = logs.map((l, i) => (i === 0 ? { ...l, removed: true } : l));
  const head = Math.max(...logs.map((l) => Number(BigInt(l.blockNumber))));
  const { fetchFn } = fakeFetch({ head, logs: removed, maxRange: 100 });
  const result = await scanLogs(client(fetchFn), { fromBlock: FIXTURE_START_BLOCK, toBlock: BigInt(head), addresses: Object.values(CONTRACTS), chunkSize: 100n });
  assert.equal(result.logs.length, logs.length - 1);
  assert.ok(result.logs.every((l) => !l.removed));
});

test("aggregates launches, quoted launches, LP locks, fees, tax, and dividend pools", () => {
  const state = createEmptyState(196, START_BLOCK);
  const events: IndexedEvent[] = [
    synth("LpLocker", "PositionLocked", { token: TOKEN_A, tokenId: "100" }, START + 10, 0),
    launched(TOKEN_A, "AAA", START + 10, 1),
    launched(TOKEN_B, "BBB", START + 20, 1),
    synth("DirectLaunchFactory", "QuotedLaunch", { token: TOKEN_B, quote: USDC, startingMc: "3000000000", extraTaxBps: 200 }, START + 20, 2),
    synth("DirectLaunchFactory", "InitialBuy", { token: TOKEN_A, buyer: CREATOR, okbIn: "1000", tokensOut: "5000" }, START + 10, 3),
    synth("FeeRouter", "FeeRouted", { token: TOKEN_A, feeRecipient: CREATOR, totalFee: "1000", creatorShare: "700", treasuryShare: "100", buybackShare: "200" }, START + 30),
    synth("FeeRouter", "FeeRouted", { token: TOKEN_A, feeRecipient: CREATOR, totalFee: "500", creatorShare: "350", treasuryShare: "50", buybackShare: "100" }, START + 31),
    synth("FeeRouter", "QuoteFeeRouted", { token: TOKEN_B, quote: USDC, feeRecipient: CREATOR, totalFee: "77", creatorShare: "54", treasuryShare: "7", buybackShare: "16" }, START + 32),
    synth("FeeRouter", "BuybackAccumulated", { amount: "300", pendingBuybackOKB: "300" }, START + 31, 1),
    synth("FeeRouter", "CreatorFeesClaimed", { recipient: CREATOR, amount: "350" }, START + 40),
    synth("FeeRouter", "TreasuryFeesClaimed", { treasury: CREATOR, amount: "50" }, START + 41),
    synth("TaxRouter", "TaxedBuy", { token: TOKEN_B, buyer: CREATOR, quoteIn: "100", taxQuote: "2", tokensOut: "9" }, START + 50),
    synth("TaxRouter", "TaxedSell", { token: TOKEN_B, seller: CREATOR, tokensIn: "9", taxQuote: "3", quoteOut: "8" }, START + 51),
    synth("HolderDividendFactory", "PoolDeployed", { launchToken: TOKEN_A, pool: "0x00000000000000000000000000000000000000d4" }, START + 60),
    synth("DirectLaunchFactory", "QuoteConfigured", { quote: USDC, allowed: true, decimals: 6, preset0: "1", preset1: "2", preset2: "3" }, START + 1),
    synth("DirectLaunchFactory", "QuoteConfigured", { quote: WOKB, allowed: false, decimals: 18, preset0: "1", preset1: "2", preset2: "3" }, START + 2),
  ];
  assert.equal(applyEvents(state, events), events.length);

  assert.equal(state.stats.tokenCount, 2);
  const [a, b] = state.tokens;
  assert.equal(a!.symbol, "AAA");
  assert.equal(a!.lpLocked, true, "PositionLocked before TokenLaunched still marks LP locked");
  assert.equal(a!.quote, WOKB);
  assert.deepEqual(a!.initialBuy, { buyer: CREATOR, amountIn: "1000", tokensOut: "5000" });
  assert.equal(a!.feesRoutedOkbWei, "1500");
  assert.equal(a!.feeRouteCount, 2);
  assert.equal(a!.dividendPool, "0x00000000000000000000000000000000000000d4");

  assert.equal(b!.symbol, "BBB");
  assert.equal(b!.lpLocked, false);
  assert.equal(b!.quote, USDC);
  assert.equal(b!.startingMc, "3000000000");
  assert.equal(b!.extraTaxBps, 200);
  assert.equal(b!.taxCollectedWei, "5");
  assert.equal(b!.taxedBuys, 1);
  assert.equal(b!.taxedSells, 1);

  const s = state.stats;
  assert.equal(s.lpLockedCount, 1);
  assert.equal(s.feeRouteCount, 2);
  assert.equal(s.feeRoutedOkbWei, "1500");
  assert.equal(s.creatorShareOkbWei, "1050");
  assert.equal(s.treasuryShareOkbWei, "150");
  assert.equal(s.buybackShareOkbWei, "300");
  assert.equal(s.quoteFeeRouteCount, 1);
  assert.equal(s.buybackAccumulatedOkbWei, "300");
  assert.equal(s.creatorFeesClaimedOkbWei, "350");
  assert.equal(s.treasuryFeesClaimedOkbWei, "50");
  assert.equal(s.taxCollectedWei, "5");
  assert.equal(s.taxedBuyCount, 1);
  assert.equal(s.taxedSellCount, 1);
  assert.equal(s.dividendPoolCount, 1);
  assert.equal(s.allowedQuoteCount, 1, "disallowed quote is not counted");
  assert.equal(s.eventCount, events.length);
  assert.deepEqual(s.warnings, []);
  assert.equal(state.dividendPools[0]!.launchToken, TOKEN_A);
});

test("aggregation warns on orphan events and bad fee splits without crashing", () => {
  const state = createEmptyState(196, START_BLOCK);
  applyEvents(state, [
    synth("DirectLaunchFactory", "QuotedLaunch", { token: TOKEN_B, quote: USDC, startingMc: "1", extraTaxBps: 0 }, START + 5),
    synth("LpLocker", "PositionLocked", { token: TOKEN_B, tokenId: "1" }, START + 6),
    launched(TOKEN_A, "AAA", START + 7),
    synth("LpLocker", "PositionLocked", { token: TOKEN_A, tokenId: "999" }, START + 8),
    synth("FeeRouter", "FeeRouted", { token: TOKEN_A, feeRecipient: CREATOR, totalFee: "100", creatorShare: "70", treasuryShare: "10", buybackShare: "10" }, START + 9),
  ]);
  assert.equal(state.stats.tokenCount, 1);
  assert.ok(state.stats.warnings.some((w) => w.includes("QuotedLaunch for unknown token")));
  assert.ok(state.stats.warnings.some((w) => w.includes("PositionLocked for unknown token")));
  assert.ok(state.stats.warnings.some((w) => w.includes("tokenId mismatch")));
  assert.ok(state.stats.warnings.some((w) => w.includes("split does not sum")));
});

test("aggregation is order independent and idempotent, and rollback recomputes totals", () => {
  const events = decodedFixture();
  const forward = createEmptyState(196, START_BLOCK);
  applyEvents(forward, events);
  const reverse = createEmptyState(196, START_BLOCK);
  applyEvents(reverse, [...events].reverse());
  assert.deepEqual(reverse.tokens, forward.tokens);
  assert.deepEqual(reverse.stats, forward.stats);

  const before = structuredClone(forward.stats);
  assert.equal(applyEvents(forward, events), 0);
  assert.deepEqual(forward.stats, before);

  const mid = events[Math.floor(events.length / 2)]!.blockNumber;
  const removed = rollbackAbove(forward, mid);
  assert.ok(removed > 0);
  assert.ok(forward.events.every((e) => e.blockNumber <= mid));
  const partial = createEmptyState(196, START_BLOCK);
  applyEvents(partial, events.filter((e) => e.blockNumber <= mid));
  assert.deepEqual(forward.tokens, partial.tokens);
  assert.deepEqual(forward.stats, partial.stats);

  rebuildDerived(forward, 4);
  assert.equal(forward.stats.unknownLogCount, 4);
});

test("fixture aggregation matches the recorded mainnet fee totals", () => {
  const state = createEmptyState(196, START_BLOCK);
  applyEvents(state, decodedFixture());
  assert.equal(state.stats.tokenCount, 6);
  assert.equal(state.stats.feeRoutedOkbWei, "1137310470743861");
  assert.equal(state.chainId, 196);
  assert.equal(state.network, "xlayer");
  assert.equal(
    state.tokens.reduce((sum, t) => sum + BigInt(t.feesRoutedOkbWei), 0n).toString(),
    state.stats.feeRoutedOkbWei,
  );
});
