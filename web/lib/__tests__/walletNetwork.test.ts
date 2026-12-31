import assert from "node:assert/strict";
import test from "node:test";
import { walletNetworkState } from "../walletNetwork.ts";

test("wallet network states distinguish unavailable and incorrect chains", () => {
  assert.equal(walletNetworkState(false, null, 196), "disconnected");
  assert.equal(walletNetworkState(false, 196, 196), "disconnected");
  assert.equal(walletNetworkState(true, null, 196), "unknown");
  assert.equal(walletNetworkState(true, 0, 196), "wrong");
  assert.equal(walletNetworkState(true, 1, 196), "wrong");
  assert.equal(walletNetworkState(true, 196, 196), "ready");
});
