/** Mocked Worker coverage for the browser 0C0C miner: success, failure, timeout, and cleanup. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address, Hex } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const { mineOkAddressInWorker } = await import("../okAddressClient.ts");
const { LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS } = await import("../config.ts");

type WorkerReply = { id: number; type: string; result?: { found: boolean; salt: Hex | null; address: Address | null; iterations: number; elapsedMs: number } };

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  terminated = false;
  posted: unknown[] = [];

  constructor() {
    MockWorker.instances.push(this);
  }

  postMessage(message: unknown) {
    this.posted.push(message);
    const id = (message as { id: number }).id;
    queueMicrotask(() => MockWorker.reply?.(this, id));
  }

  terminate() {
    this.terminated = true;
  }

  static reply: ((worker: MockWorker, id: number) => void) | null = null;
}

const options = {
  creator: "0x1111111111111111111111111111111111111111" as Address,
  name: "Night Market",
  symbol: "NIGHT",
  inputs: {
    nonce: 0n,
    deployer: LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS as Address,
    initCodeHash: ("0x" + "11".repeat(32)) as Hex,
  },
  timeoutMs: 40,
  maxIterations: 100,
};

function installWorker() {
  MockWorker.instances = [];
  MockWorker.reply = null;
  Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: MockWorker });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { hardwareConcurrency: 2 },
  });
}

function assertCleanedUp() {
  assert.equal(MockWorker.instances.length, 2);
  for (const worker of MockWorker.instances) assert.equal(worker.terminated, true);
}

test("worker miner returns the first 0C0C result and terminates every worker", async () => {
  installWorker();
  const address = "0x2222222222222222222222222222222222220C0C" as Address;
  const salt = ("0x" + "ab".repeat(32)) as Hex;
  MockWorker.reply = (worker, id) => {
    worker.onmessage?.({
      data: { id, type: "done", result: { found: true, salt, address, iterations: 12, elapsedMs: 3 } },
    } as MessageEvent<WorkerReply>);
  };
  const result = await mineOkAddressInWorker(options);
  assert.equal(result.found, true);
  assert.equal(result.address, address);
  assert.equal(result.salt, salt);
  assertCleanedUp();
});

test("worker miner reports failure when every worker misses, and terminates them", async () => {
  installWorker();
  MockWorker.reply = (worker, id) => {
    worker.onmessage?.({
      data: { id, type: "done", result: { found: false, salt: null, address: null, iterations: 7, elapsedMs: 2 } },
    } as MessageEvent<WorkerReply>);
  };
  const result = await mineOkAddressInWorker(options);
  assert.equal(result.found, false);
  assert.equal(result.salt, null);
  assert.equal(result.iterations, 14);
  assertCleanedUp();
});

test("worker miner reports failure when a worker errors, and terminates them", async () => {
  installWorker();
  MockWorker.reply = (worker) => {
    worker.onerror?.(new Event("error"));
  };
  const result = await mineOkAddressInWorker(options);
  assert.equal(result.found, false);
  assertCleanedUp();
});

test("worker miner times out, terminates every worker, and leaves no pending timer", async () => {
  installWorker();
  MockWorker.reply = () => {
    /* workers stay silent until the client timeout */
  };
  const started = Date.now();
  const result = await mineOkAddressInWorker({ ...options, timeoutMs: 30 });
  assert.equal(result.found, false);
  assert.ok(Date.now() - started >= 30);
  assertCleanedUp();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assertCleanedUp();
});
