import type { PublicClient } from "viem";
import type { ChainKey } from "./chains";

const MAX_BLOCK_TIMES = 4_000;
const blockTimes = new Map<string, bigint>();
const blockTimeInflight = new Map<string, Promise<bigint>>();

function remember(key: string, timestamp: bigint): void {
  if (blockTimes.size >= MAX_BLOCK_TIMES && !blockTimes.has(key)) {
    const oldest = blockTimes.keys().next().value;
    if (oldest !== undefined) blockTimes.delete(oldest);
  }
  blockTimes.set(key, timestamp);
}

/** One timestamp read per chain and block, shared by token pages that open together. */
export async function readBlockTimestamp(
  chainKey: ChainKey,
  client: PublicClient,
  blockNumber: bigint,
): Promise<bigint> {
  const key = `${chainKey}:${blockNumber.toString()}`;
  const hit = blockTimes.get(key);
  if (hit !== undefined) return hit;
  const pending = blockTimeInflight.get(key);
  if (pending) return pending;
  const task = client
    .getBlock({ blockNumber })
    .then((block) => {
      remember(key, block.timestamp);
      return block.timestamp;
    })
    .finally(() => {
      blockTimeInflight.delete(key);
    });
  blockTimeInflight.set(key, task);
  return task;
}

export function cachedBlockTimestampCount(): number {
  return blockTimes.size;
}
