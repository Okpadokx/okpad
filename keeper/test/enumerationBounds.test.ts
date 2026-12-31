import assert from "node:assert/strict";
import { test } from "node:test";
import { mapLimit } from "../src/enumerate.js";
import { mapLimit as watchMapLimit } from "../src/watchChain.js";

test("invalid concurrency still processes every item in order", async () => {
  for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 0.5]) {
    assert.deepEqual(await mapLimit([3, 1, 2], limit, async (n) => n * 2), [6, 2, 4]);
    assert.deepEqual(await watchMapLimit([3, 1, 2], limit, async (n) => n * 2), [6, 2, 4]);
  }
  assert.deepEqual(await mapLimit([], 0, async (n: number) => n), []);
  await assert.rejects(mapLimit([1], 1, async () => { throw new Error("offline"); }), /offline/);
});
