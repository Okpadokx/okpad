/**
 * Chunked eth_getLogs scanner with an adaptive block range.
 *
 * Starts at `chunkSize` blocks per request. When an endpoint reports that the
 * range or result set is too large, the range is halved and retried. After a
 * streak of successful requests the range grows back toward the configured size.
 */
import { isRangeLimitError, RpcError, type RpcClient, type RpcLog } from "./rpc.js";

export interface ScanOptions {
  fromBlock: bigint;
  toBlock: bigint;
  addresses: string[];
  chunkSize: bigint;
  minChunkSize?: bigint;
  /** Called after each successfully fetched range, in ascending block order. */
  onRange?: (range: { fromBlock: bigint; toBlock: bigint; logs: RpcLog[] }) => Promise<void> | void;
  log?: (message: string) => void;
}

export interface ScanResult {
  logs: RpcLog[];
  requests: number;
  rangeReductions: number;
  finalChunkSize: bigint;
}

const GROW_AFTER_SUCCESSES = 20;

export function compareLogs(a: RpcLog, b: RpcLog): number {
  const blockDiff = BigInt(a.blockNumber) - BigInt(b.blockNumber);
  if (blockDiff !== 0n) return blockDiff < 0n ? -1 : 1;
  const txDiff = Number(BigInt(a.transactionIndex)) - Number(BigInt(b.transactionIndex));
  if (txDiff !== 0) return txDiff;
  return Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex));
}

export async function scanLogs(client: RpcClient, options: ScanOptions): Promise<ScanResult> {
  const minChunk = options.minChunkSize ?? 1n;
  const maxChunk = options.chunkSize < minChunk ? minChunk : options.chunkSize;
  const log = options.log ?? (() => {});
  let chunk = maxChunk;
  let from = options.fromBlock;
  let requests = 0;
  let rangeReductions = 0;
  let successStreak = 0;
  const logs: RpcLog[] = [];

  while (from <= options.toBlock) {
    const to = from + chunk - 1n > options.toBlock ? options.toBlock : from + chunk - 1n;
    let batch: RpcLog[];
    try {
      requests++;
      batch = await client.getLogs({ fromBlock: from, toBlock: to, address: options.addresses });
    } catch (error) {
      if (error instanceof RpcError && isRangeLimitError(error) && to > from) {
        const span = to - from + 1n;
        const reduced = span / 2n < minChunk ? minChunk : span / 2n;
        chunk = reduced;
        rangeReductions++;
        successStreak = 0;
        log(`range limit hit for ${from}-${to}; reducing chunk to ${chunk} blocks`);
        continue;
      }
      throw error;
    }
    const sorted = batch.filter((l) => !l.removed).sort(compareLogs);
    logs.push(...sorted);
    if (options.onRange) await options.onRange({ fromBlock: from, toBlock: to, logs: sorted });
    from = to + 1n;
    successStreak++;
    if (successStreak >= GROW_AFTER_SUCCESSES && chunk < maxChunk) {
      chunk = chunk * 2n > maxChunk ? maxChunk : chunk * 2n;
      successStreak = 0;
    }
  }

  return { logs, requests, rangeReductions, finalChunkSize: chunk };
}
