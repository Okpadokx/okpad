/// <reference lib="webworker" />
import { mineOkAddress, type MineOkAddressOptions } from "../lib/okAddressMine";
import type { Address, Hex } from "viem";

export type OkAddressWorkerRequest = {
  id: number;
  options: {
    creator: Address;
    name: string;
    symbol: string;
    inputs: { nonce: string; deployer: Address; initCodeHash: Hex };
    quote?: Address | string | null;
    timeoutMs?: number;
    maxIterations?: number;
    startSalt?: number[];
  };
};

self.onmessage = (event: MessageEvent<OkAddressWorkerRequest>) => {
  const { id, options } = event.data;
  const mineOptions: MineOkAddressOptions = {
    creator: options.creator,
    name: options.name,
    symbol: options.symbol,
    inputs: {
      nonce: BigInt(options.inputs.nonce),
      deployer: options.inputs.deployer,
      initCodeHash: options.inputs.initCodeHash,
    },
    quote: options.quote,
    timeoutMs: options.timeoutMs,
    maxIterations: options.maxIterations,
    startSalt: options.startSalt ? Uint8Array.from(options.startSalt) : undefined,
    onProgress: (iterations) => {
      self.postMessage({ id, type: "progress", iterations });
    },
  };
  const result = mineOkAddress(mineOptions);
  self.postMessage({ id, type: "done", result });
};
