import assert from "node:assert/strict";
import test from "node:test";
import { addressFromPath, createLaunchCheck, launchedOnAny } from "../tokenLookup.ts";

const A = ("0x" + "a".repeat(40)) as `0x${string}`;

test("only full addresses are accepted from the URL", () => {
  assert.equal(addressFromPath("0x" + "A".repeat(40)), A);
  assert.equal(addressFromPath("%20" + A + " "), A);
  for (const bad of ["", "0x123", A + "0", "a".repeat(40), "0x" + "g".repeat(40), "%E0%A4%A", undefined, ["x"]]) {
    assert.equal(addressFromPath(bad), null, String(bad));
  }
});

test("a new launch stops being unknown within seconds, and stays known", async () => {
  let launched = false;
  let reads = 0;
  let time = 0;
  const check = createLaunchCheck(async () => { reads += 1; return launched; }, { now: () => time });
  assert.equal(await check(A), "unknown");
  assert.equal(await check(A), "unknown");
  assert.equal(reads, 1);
  launched = true;
  time = 5_001;
  assert.equal(await check(A), "launched");
  time = 1e12;
  assert.equal(await check(A), "launched");
  assert.equal(reads, 2);
});

test("a failing or slow network is never treated as not found", async () => {
  let calls = 0;
  const failing = createLaunchCheck(async () => { calls += 1; throw new Error("down"); });
  assert.equal(await failing(A), "unsure");
  assert.equal(await failing(A), "unsure");
  assert.equal(calls, 2, "a failure must not be remembered");
  assert.equal(await createLaunchCheck(() => new Promise(() => {}), { timeoutMs: 10 })(A), "unsure");
});

test("launchedOnAny: one yes wins, a failed read is never a no", async () => {
  assert.equal(await launchedOnAny(["v15", "v16"], async (f) => f === "v15"), true);
  assert.equal(await launchedOnAny(["v15", "v16"], async () => false), false);
  assert.equal(await launchedOnAny(["v15", "v16"], async (f) => { if (f === "v16") throw new Error("down"); return true; }), true);
  await assert.rejects(launchedOnAny(["v15", "v16"], async (f) => { if (f === "v16") throw new Error("down"); return false; }), /down/);
});
