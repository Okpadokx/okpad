import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyScanState, scanFailedPayoutUsers, scanHolders } from "../src/holders.js";

const target = "0x1111111111111111111111111111111111111111";
const rpc = { getLogs: async () => [], getBlockHash: async () => null } as never;

test("an unavailable checkpoint cannot mark a holder scan complete", async () => {
  const state = emptyScanState();
  const result = await scanHolders({ rpc, token: target, startBlock: 1n, toBlock: 2n, chunkSize: 2n, state });
  assert.equal(result.complete, false);
  assert.equal(result.logsApplied, 0);
  assert.deepEqual(result.state, emptyScanState());
});

test("an unavailable checkpoint cannot mark a failed-payout scan complete", async () => {
  const state = { lastBlock: null, lastBlockHash: null, users: {} };
  const result = await scanFailedPayoutUsers({ rpc, pool: target, startBlock: 1n, toBlock: 2n, chunkSize: 2n, state });
  assert.equal(result.complete, false);
  assert.deepEqual(result.state, { lastBlock: null, lastBlockHash: null, users: {} });
});

test("a lagging node does not erase saved scan state", async () => {
  const holderState = { lastBlock: "4", lastBlockHash: "0xabc", balances: { [target]: "7" }, seen: { [target]: 1 as const } };
  const failedState = { lastBlock: "4", lastBlockHash: "0xabc", users: { [target]: 1 as const } };
  for (const toBlock of [3n, 6n]) {
    const holders = await scanHolders({ rpc, token: target, startBlock: 1n, toBlock, chunkSize: 2n, state: holderState });
    const failed = await scanFailedPayoutUsers({ rpc, pool: target, startBlock: 1n, toBlock, chunkSize: 2n, state: failedState });
    assert.equal(holders.complete, false);
    assert.equal(failed.complete, false);
    assert.deepEqual(holders.state, holderState);
    assert.deepEqual(failed.state, failedState);
  }
});
