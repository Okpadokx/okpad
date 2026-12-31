/** A cold token page finds the launch block with a short timestamp search, and later pages reuse those reads. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { resolveLaunchBlock } = await import("../marketData.ts");
const { findLaunchRange } = await import("../creatorHoldings.ts");
const { readBlockTimestamp } = await import("../blockTime.ts");

test("resolveLaunchBlock stays inside the launch-range read budget", async () => {
  let reads = 0;
  const latest = 20_000_000n;
  const createdAt = 7_654_321n;
  const found = await resolveLaunchBlock(async (block) => {
    reads += 1;
    return block;
  }, createdAt, 0n, latest);
  const range = await findLaunchRange(async (block) => block, createdAt, 0n, latest);
  assert.ok(range);
  assert.equal(found, range.from);
  assert.ok(found <= createdAt, `${found} is after the launch second`);
  assert.ok(reads <= 8, `${reads} timestamp reads`);
});

test("resolveLaunchBlock falls back to the deploy block when the launch time is missing", async () => {
  const found = await resolveLaunchBlock(async () => {
    throw new Error("should not read");
  }, 0n, 123n, 999n);
  assert.equal(found, 123n);
});

test("the same block timestamp is read once", async () => {
  let reads = 0;
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
      reads += 1;
      return { timestamp: blockNumber * 2n };
    },
  };
  const first = await readBlockTimestamp("mainnet", client as never, 50n);
  const second = await readBlockTimestamp("mainnet", client as never, 50n);
  assert.equal(first, 100n);
  assert.equal(second, 100n);
  assert.equal(reads, 1);
});
