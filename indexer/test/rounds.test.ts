import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeEventTopics, encodeAbiParameters } from "viem";
import { decodeLog } from "../src/decode.js";
import { holderDividendFactoryEvents, legacyHolderDividendFactoryEvents } from "../src/eventAbis.js";
import { applyEvents, createEmptyState } from "../src/state.js";
import type { RpcLog } from "../src/rpc.js";

const FACTORY = "0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca";
const TOKEN = "0x00000000000000000000000000000000000000a1";
const POOL = "0x00000000000000000000000000000000000000d4";
const V3 = "0x00000000000000000000000000000000000000e5";
const USDC = "0x00000000000000000000000000000000000000c6";

function log(topics: string[], data: string): RpcLog {
  return {
    address: FACTORY,
    topics,
    data,
    blockNumber: "0x10",
    blockHash: "0x" + "aa".repeat(32),
    transactionHash: "0x" + "bb".repeat(32),
    transactionIndex: "0x0",
    logIndex: "0x0",
  } as unknown as RpcLog;
}

test("decodes automatic-dividends PoolDeployed with v3Pool and rewardAsset", () => {
  const topics = (encodeEventTopics as unknown as (a: unknown) => string[])({
    abi: holderDividendFactoryEvents,
    eventName: "PoolDeployed",
    args: { launchToken: TOKEN, pool: POOL, v3Pool: V3 },
  });
  const data = encodeAbiParameters([{ type: "address" }], [USDC]);
  const out = decodeLog(log(topics, data));
  assert.ok(out.event);
  assert.equal(out.event!.eventName, "PoolDeployed");
  assert.equal(out.event!.args.v3Pool, V3);
  assert.equal(out.event!.args.rewardAsset, USDC);
  const state = createEmptyState(196, 1n);
  applyEvents(state, [out.event!]);
  assert.equal(state.dividendPools[0]!.v3Pool, V3);
  assert.equal(state.dividendPools[0]!.rewardAsset, USDC);
});

test("still decodes legacy staking-era PoolDeployed events", () => {
  const topics = (encodeEventTopics as unknown as (a: unknown) => string[])({
    abi: legacyHolderDividendFactoryEvents,
    eventName: "PoolDeployed",
    args: { launchToken: TOKEN, pool: POOL },
  });
  const out = decodeLog(log(topics, "0x"));
  assert.ok(out.event);
  assert.equal(out.event!.eventName, "PoolDeployed");
  assert.equal(out.event!.args.pool, POOL);
  const state = createEmptyState(196, 1n);
  applyEvents(state, [out.event!]);
  assert.equal(state.dividendPools[0]!.pool, POOL);
  assert.equal(state.dividendPools[0]!.v3Pool, null);
  assert.equal(state.dividendPools[0]!.rewardAsset, null);
});
