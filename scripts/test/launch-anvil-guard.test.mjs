import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { assertAnvilRunning, waitForAnvil, watchAnvil } from "../launch-day/anvil-guard.mjs";
import { startAnvilFork } from "../launch-day/lib.mjs";

function childProcess() {
  return Object.assign(new EventEmitter(), {
    pid: 123, killed: false, exitCode: null, signalCode: null, stdout: new PassThrough(),
  });
}

test("an unrelated RPC cannot become ready before the tracked child binds", async () => {
  const child = watchAnvil(childProcess(), 18547);
  let reads = 0;
  await assert.rejects(
    waitForAnvil(child, "http://127.0.0.1:18547", async () => { reads++; return "0xc4"; }, { tries: 1, delayMs: 0 }),
    /did not become ready/,
  );
  assert.equal(reads, 0);
  assert.throws(() => assertAnvilRunning(child), /not bound/);
  child.stdout.end();
});

test("only the expected bind address enables RPC and exit disables it", async () => {
  const child = watchAnvil(childProcess(), 18547);
  child.stdout.write("Listening on 127.0.0.1:18548\n");
  assert.throws(() => assertAnvilRunning(child), /not bound/);
  child.stdout.write("Listening on 127.0.0.1:18547\n");
  assertAnvilRunning(child);
  assert.equal(await waitForAnvil(child, "http://127.0.0.1:18547", async () => "0xc4"), "0xc4");
  await assert.rejects(waitForAnvil(child, "http://127.0.0.1:18548", async () => "0xc4"), /does not match/);
  child.exitCode = 1;
  assert.throws(() => assertAnvilRunning(child), /not running/);
  child.stdout.end();
});

test("spawn errors and exit during readiness fail closed", async () => {
  const failed = watchAnvil(childProcess(), 18547);
  failed.emit("error", new Error("bind failed"));
  assert.throws(() => assertAnvilRunning(failed), /bind failed/);
  failed.stdout.end();
  const child = watchAnvil(childProcess(), 18547);
  child.stdout.write("Listening on 127.0.0.1:18547\n");
  await assert.rejects(
    waitForAnvil(child, "http://127.0.0.1:18547", async () => { child.exitCode = 1; return "0xc4"; }, { tries: 2, delayMs: 0 }),
    /not running/,
  );
  child.stdout.end();
});

test("invalid ports are rejected before starting a process", () => {
  for (const port of [0, -1, 65536, NaN]) {
    assert.throws(() => startAnvilFork({ port, forkUrl: "http://localhost", logFile: "" }), /Invalid Anvil port/);
  }
});
