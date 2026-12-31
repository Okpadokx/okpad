import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFunctionResult } from "viem";
import { factoryAbi } from "../src/abis.js";
import { listLaunchTokens, mapLimit } from "../src/enumerate.js";

test("invalid concurrency still processes every item in order", async () => {
  for (const limit of [NaN, Infinity, -1, 0, 0.5]) {
    assert.deepEqual(await mapLimit([3, 1, 2], limit, async (n) => n * 2), [6, 2, 4]);
  }
  assert.deepEqual(await mapLimit([], 0, async (n: number) => n), []);
  await assert.rejects(mapLimit([1], 1, async () => { throw new Error("offline"); }), /offline/);
});

test("empty factory lists and RPC errors are handled separately", async () => {
  const factory = "0x1111111111111111111111111111111111111111";
  const empty = { call: async () => encodeFunctionResult({ abi: factoryAbi, functionName: "tokenCount", result: 0n }) };
  assert.deepEqual(await listLaunchTokens(empty as never, factory), []);
  const offline = { call: async () => { throw new Error("RPC offline"); } };
  await assert.rejects(listLaunchTokens(offline as never, factory), /RPC offline/);
});
