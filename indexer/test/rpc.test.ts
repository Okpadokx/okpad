import { test } from "node:test";
import assert from "node:assert/strict";
import { AllEndpointsFailedError, isRangeLimitError, RpcClient, RpcError } from "../src/rpc.js";
import { scanLogs } from "../src/scanner.js";
import { fakeFetch, mainnetLogs } from "./helpers.js";
import { CONTRACTS } from "../src/config.js";

const A = "https://rpc-a.example";
const B = "https://rpc-b.example";
const noSleep = async () => {};

test("fails over to the second endpoint when the first is down", async () => {
  const { fetchFn, calls } = fakeFetch({ head: 100, logs: [], downUrls: [A] });
  const client = new RpcClient({ urls: [A, B], fetchFn, sleep: noSleep });
  assert.equal(await client.blockNumber(), 100n);
  assert.equal(client.stats.failovers, 1);
  assert.deepEqual(calls.map((c) => c.url), [A, B]);
  // The healthy endpoint is preferred for the next request.
  await client.blockNumber();
  assert.equal(calls[2]!.url, B);
});

test("retries with backoff and throws when every endpoint fails", async () => {
  const { fetchFn } = fakeFetch({ head: 100, logs: [], downUrls: [A, B] });
  let sleeps = 0;
  const client = new RpcClient({
    urls: [A, B],
    fetchFn,
    maxRetries: 3,
    sleep: async () => {
      sleeps++;
    },
  });
  await assert.rejects(client.blockNumber(), AllEndpointsFailedError);
  assert.equal(client.stats.requests, 6);
  assert.equal(sleeps, 2);
});

test("recognises X Layer block-range limit errors", () => {
  assert.equal(isRangeLimitError(new RpcError("block range greater than 100 max", -32602)), true);
  assert.equal(isRangeLimitError(new RpcError("query returned more than 10000 results")), true);
  assert.equal(isRangeLimitError(new RpcError("execution reverted")), false);
});

test("scanner chunks ranges and returns logs in chain order", async () => {
  const logs = mainnetLogs();
  const { fetchFn, calls } = fakeFetch({ head: 79_684_400, logs });
  const client = new RpcClient({ urls: [A], fetchFn, sleep: noSleep });
  const result = await scanLogs(client, {
    fromBlock: 79_646_597n,
    toBlock: 79_684_396n,
    addresses: Object.values(CONTRACTS),
    chunkSize: 100n,
  });
  assert.equal(result.logs.length, logs.length);
  assert.equal(result.requests, Math.ceil((79_684_396 - 79_646_597 + 1) / 100));
  assert.equal(calls.filter((c) => c.method === "eth_getLogs").length, result.requests);
  for (let i = 1; i < result.logs.length; i++) {
    const prev = result.logs[i - 1]!;
    const cur = result.logs[i]!;
    const pb = BigInt(prev.blockNumber);
    const cb = BigInt(cur.blockNumber);
    assert.ok(pb < cb || (pb === cb && Number(BigInt(prev.logIndex)) < Number(BigInt(cur.logIndex))));
  }
});

test("scanner halves the range when the endpoint rejects it, then continues", async () => {
  const logs = mainnetLogs();
  const { fetchFn } = fakeFetch({ head: 79_650_000, logs, maxRange: 100 });
  const client = new RpcClient({ urls: [A, B], fetchFn, sleep: noSleep });
  const result = await scanLogs(client, {
    fromBlock: 79_646_597n,
    toBlock: 79_646_996n,
    addresses: Object.values(CONTRACTS),
    chunkSize: 400n,
  });
  assert.ok(result.rangeReductions >= 2, "expected range reductions, got " + result.rangeReductions);
  assert.ok(result.finalChunkSize <= 100n);
  const expected = logs.filter((l) => BigInt(l.blockNumber) <= 79_646_996n).length;
  assert.equal(result.logs.length, expected);
});

test("scanner covers the final partial range exactly once", async () => {
  const ranges: [bigint, bigint][] = [];
  const { fetchFn } = fakeFetch({ head: 1000, logs: [] });
  const client = new RpcClient({ urls: [A], fetchFn, sleep: noSleep });
  await scanLogs(client, {
    fromBlock: 10n,
    toBlock: 34n,
    addresses: [],
    chunkSize: 10n,
    onRange: (r) => {
      ranges.push([r.fromBlock, r.toBlock]);
    },
  });
  assert.deepEqual(ranges, [
    [10n, 19n],
    [20n, 29n],
    [30n, 34n],
  ]);
});
