/** "Nobody launched yet" and "X Layer didn't answer" must never be mixed up. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address } from "viem";
import { FakeChain } from "./helpers/fakeChain.ts";

const NEW = "0x1600000000000000000000000000000000000001" as Address;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = NEW;
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = "0x1600000000000000000000000000000000000002";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { V1_5_SUITE: OLD } = await import("../suites.ts");
const { readLaunchpadState } = await import("../rpc.ts");
const { getLaunchSnapshot } = await import("../snapshotCache.ts");
const { completeSnapshot } = await import("../snapshotMerge.ts");

const token = (address: string, pool: string) => ({ address: address as Address, pool: pool as Address, creator: NEW, symbol: "T", createdAt: 5n });
const suite = (factory: Address, feeRouter: string, tokens: ReturnType<typeof token>[]) => ({ factory, feeRouter: feeRouter as Address, tokens, creatorFees: 0n, quoteFees: {} });
const none = new FakeChain([suite(NEW, process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS!, []), suite(OLD.factory, OLD.feeRouter, [])]);

test("no answer from X Layer is an error, not an empty list", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(readLaunchpadState("mainnet"), /could not be read/);
});

test("blocks load but the factories don't: the site must not say that nobody launched", async () => {
  none.down = new Set([NEW, OLD.factory.toLowerCase()]);
  globalThis.fetch = none.fetch as typeof fetch;
  await assert.rejects(getLaunchSnapshot("mainnet"), /could not be read/);
});

test("a factory that answers zero is an empty list", async () => {
  none.down = new Set();
  globalThis.fetch = none.fetch as typeof fetch;
  const state = await readLaunchpadState("mainnet");
  assert.equal(state.tokens.length, 0);
  assert.equal(state.deployed, true);
  assert.equal(state.incompleteSuites, undefined);
});

test("when only the new factory is silent, the list says it is incomplete", async () => {
  const chain = new FakeChain([
    suite(NEW, process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS!, [token("0x0000000000000000000000000000000000000601", "0x0000000000000000000000000000000000000602")]),
    suite(OLD.factory, OLD.feeRouter, [token("0x0000000000000000000000000000000000000501", "0x0000000000000000000000000000000000000502")]),
  ]);
  chain.down = new Set([NEW]);
  globalThis.fetch = chain.fetch as typeof fetch;
  const state = await readLaunchpadState("mainnet");
  assert.equal(state.tokens.length, 1);
  assert.deepEqual(state.incompleteSuites, [NEW]);
});

test("a fee contract that can't be read is unknown, not zero, and the site keeps its last figures", async () => {
  const chain = new FakeChain([
    suite(NEW, process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS!, [token("0x0000000000000000000000000000000000000601", "0x0000000000000000000000000000000000000602")]),
    suite(OLD.factory, OLD.feeRouter, []),
  ]);
  globalThis.fetch = chain.fetch as typeof fetch;
  assert.ok((await readLaunchpadState("mainnet")).feeRouter);
  chain.down = new Set([process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS!]);
  const state = await readLaunchpadState("mainnet");
  assert.ok(state.tokens.length > 0);
  assert.equal(state.feeRouter, null);
  const kept = { tokens: [], blockNumber: "1", deployed: true, feeRouter: { totalFeesCollected: "5" } } as never;
  assert.deepEqual(completeSnapshot({ ...(kept as object), feeRouter: null } as never, kept).feeRouter, { totalFeesCollected: "5" });
});
