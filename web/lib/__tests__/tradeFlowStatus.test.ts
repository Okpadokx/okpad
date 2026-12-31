import assert from "node:assert/strict";
import test from "node:test";
import { tradeFlowUpdateMessage } from "../tradeFlow.ts";

test("a failed update distinguishes cached trades from an empty feed", () => {
  assert.equal(tradeFlowUpdateMessage(true, true), "Trade updates are unavailable. Showing the last available trades.");
  assert.equal(tradeFlowUpdateMessage(true, false), "Trade updates are unavailable.");
});

test("successful updates clear the failure notice", () => {
  assert.equal(tradeFlowUpdateMessage(false, true), null);
  assert.equal(tradeFlowUpdateMessage(false, false), null);
});
