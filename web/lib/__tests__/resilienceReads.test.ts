import assert from "node:assert/strict";
import test from "node:test";
import { timestampIso } from "../format.ts";

test("chain timestamps outside the date range are omitted", () => {
  assert.equal(timestampIso(0n), null);
  assert.equal(timestampIso(-1n), null);
  assert.equal(timestampIso(1n), "1970-01-01T00:00:01.000Z");
  assert.ok(timestampIso(8_640_000_000_000n));
  assert.equal(timestampIso(8_640_000_000_001n), null);
  assert.equal(timestampIso(2n ** 256n), null);
});
