import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OWNABLE, ZERO, inspectAll, isTwoStepTarget, planOwnershipTransfers, readOwner, readPendingOwner, readThreshold,
} from "../v16/safe-ownership.mjs";

const address = "0x" + "12".repeat(20);
const word = (value) => "0x" + value.slice(2).padStart(64, "0");
const target = (version, name = "FeeRouter") => ({ version, name, address });

test("ownership mode follows the documented version and contract", () => {
  for (const name of OWNABLE) {
    assert.equal(isTwoStepTarget(target("1.6", name)), true);
    assert.equal(isTwoStepTarget(target("1.5", name)), name === "HolderDividendFactory");
  }
  assert.throws(() => isTwoStepTarget(target("1.7")), /unknown ownership target/);
  assert.throws(() => isTwoStepTarget(target("1.6", "Unknown")), /unknown ownership target/);
});

test("two-step read failures stop inspection, including RPC and decoding errors", async () => {
  for (const failure of [new Error("RPC unavailable"), new Error("execution reverted"), "0x", "0x1234"]) {
    const rpc = async (method, [call]) => {
      assert.equal(method, "eth_call");
      if (call.data === "0x8da5cb5b") return word(address);
      assert.equal(call.data, "0xe30c3978");
      if (failure instanceof Error) throw failure;
      return failure;
    };
    await assert.rejects(inspectAll(rpc, [target("1.6")]));
    await assert.rejects(inspectAll(rpc, [target("1.5", "HolderDividendFactory")]));
  }
});

test("one-step contracts do not call pendingOwner; two-step contracts retain zero pending", async () => {
  const calls = [];
  const rpc = async (method, [call]) => {
    assert.equal(method, "eth_call");
    calls.push(call.data);
    return call.data === "0x8da5cb5b" ? word(address) : word(ZERO);
  };
  const rows = await inspectAll(rpc, [target("1.5"), target("1.6")]);
  assert.deepEqual(calls, ["0x8da5cb5b", "0x8da5cb5b", "0xe30c3978"]);
  assert.equal(rows[0].twoStep, false);
  assert.equal(rows[0].pending, null);
  assert.equal(rows[1].twoStep, true);
  assert.equal(rows[1].pending, ZERO);
});

test("ABI reads reject malformed words and accept generated addresses and uints", async () => {
  let seed = 0x81f94a23;
  const next = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return seed >>> 0;
  };
  for (let i = 0; i < 500; i++) {
    const addr = "0x" + Array.from({ length: 5 }, () => next().toString(16).padStart(8, "0")).join("");
    assert.equal(await readOwner(async () => word(addr), address), addr);
    assert.equal(await readPendingOwner(async () => word(addr), address), addr);
    const n = BigInt(next());
    assert.equal(await readThreshold(async () => "0x" + n.toString(16).padStart(64, "0"), address), n);
    for (const bad of ["0x" + addr.slice(2), "0x1" + word(addr).slice(3), word(addr).slice(0, -1), word(addr) + "00"]) {
      await assert.rejects(readOwner(async () => bad, address), /invalid address/);
    }
  }
  for (const bad of [null, "0x", "0x1", "0x" + "g".repeat(64)]) {
    await assert.rejects(readThreshold(async () => bad, address), /invalid uint/);
  }
});

test("ownership planning validates every target before allowing any transfer", () => {
  const owner = "0x" + "11".repeat(20);
  const safe = "0x" + "22".repeat(20);
  const other = "0x" + "33".repeat(20);
  const row = (overrides = {}) => ({
    version: "1.6", name: "FeeRouter", address, owner, pending: ZERO, twoStep: true, ...overrides,
  });

  assert.deepEqual(
    planOwnershipTransfers([
      row(), row({ pending: safe }), row({ owner: safe }), row({ owner: safe, pending: safe }),
      row({ version: "1.5", twoStep: false, pending: null }),
    ], owner, safe).map((r) => r.action),
    ["transfer", "accept", "skip", "accept", "transfer"],
  );
  // An unexpected owner or pending owner in any later row blocks the entire plan.
  assert.throws(() => planOwnershipTransfers([row(), row({ owner: other, pending: safe })], owner, safe), /owner is/);
  assert.throws(() => planOwnershipTransfers([row(), row({ pending: other })], owner, safe), /pending owner/);
  assert.throws(() => planOwnershipTransfers([row({ owner: safe, pending: other })], owner, safe), /pending owner/);
  assert.throws(() => planOwnershipTransfers([row({ pending: null })], owner, safe), /not an address/);
});
