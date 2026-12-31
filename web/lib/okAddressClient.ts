/**
 * Starts the 0C0C miner in a worker. Falls back to the in-process miner only when
 * Worker is missing, which is the Node test environment.
 */
import type { Address } from "viem";
import {
  mineOkAddress,
  OK_ADDRESS_MINE_MAX_ITERATIONS,
  OK_ADDRESS_MINE_TIMEOUT_MS,
  type MineOkAddressResult,
} from "./okAddressMine";
import type { PredictInputs } from "./okAddress";

export type MineOkAddressClientOptions = {
  creator: Address;
  name: string;
  symbol: string;
  inputs: PredictInputs;
  quote?: Address | string | null;
  timeoutMs?: number;
  maxIterations?: number;
};

function workerCount(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(8, cores));
}

function randomStart(): number[] {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes);
}

export async function mineOkAddressInWorker(options: MineOkAddressClientOptions): Promise<MineOkAddressResult> {
  const timeoutMs = options.timeoutMs ?? OK_ADDRESS_MINE_TIMEOUT_MS;
  const maxIterations = options.maxIterations ?? OK_ADDRESS_MINE_MAX_ITERATIONS;

  if (typeof Worker === "undefined") {
    return mineOkAddress({ ...options, timeoutMs, maxIterations });
  }

  const workers: Worker[] = [];
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopWorkers = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    for (const worker of workers) worker.terminate();
  };
  try {
    return await new Promise<MineOkAddressResult>((resolve) => {
      let settled = false;
      let finished = 0;
      let iterations = 0;
      const count = workerCount();
      const finish = (result: MineOkAddressResult) => {
        if (settled) return;
        settled = true;
        stopWorkers();
        resolve(result);
      };

      for (let i = 0; i < count; i++) {
        const worker = new Worker(new URL("../workers/okAddress.worker.ts", import.meta.url), { type: "module" });
        workers.push(worker);
        const id = i + 1;
        worker.onmessage = (event: MessageEvent<{ id: number; type: string; result?: MineOkAddressResult }>) => {
          if (event.data.id !== id) return;
          if (event.data.type === "progress") return;
          const result = event.data.result;
          if (result?.found && result.salt && result.address) {
            finish({ ...result, elapsedMs: Date.now() - started });
            return;
          }
          finished += 1;
          iterations += result?.iterations ?? 0;
          if (finished >= count) {
            finish({
              found: false,
              salt: null,
              address: null,
              iterations,
              elapsedMs: Date.now() - started,
            });
          }
        };
        worker.onerror = () => {
          finished += 1;
          if (finished >= count && !settled) {
            finish({
              found: false,
              salt: null,
              address: null,
              iterations,
              elapsedMs: Date.now() - started,
            });
          }
        };
        worker.postMessage({
          id,
          options: {
            creator: options.creator,
            name: options.name,
            symbol: options.symbol,
            inputs: {
              nonce: options.inputs.nonce.toString(),
              deployer: options.inputs.deployer,
              initCodeHash: options.inputs.initCodeHash,
            },
            quote: options.quote ?? null,
            timeoutMs,
            maxIterations: Math.ceil(maxIterations / count),
            startSalt: randomStart(),
          },
        });
      }

      timer = setTimeout(() => {
        finish({
          found: false,
          salt: null,
          address: null,
          iterations,
          elapsedMs: Date.now() - started,
        });
      }, timeoutMs + 250);
    });
  } catch {
    stopWorkers();
    return { found: false, salt: null, address: null, iterations: 0, elapsedMs: Date.now() - started };
  }
}
