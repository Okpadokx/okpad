import {
  decodeFunctionResult,
  encodeFunctionData,
  type Address,
} from "viem";
import { CHAINS, type ChainKey } from "../chains.ts";
import { MULTICALL3 } from "../config.ts";
import { metricsMulticall3Abi } from "./abis.ts";

export type RawRpcLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  removed?: boolean;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class MetricsRpcError extends Error {
  readonly code?: number;
  readonly httpStatus?: number;
  readonly endpoint?: string;

  constructor(message: string, opts?: { code?: number; httpStatus?: number; endpoint?: string }) {
    super(message);
    this.name = "MetricsRpcError";
    this.code = opts?.code;
    this.httpStatus = opts?.httpStatus;
    this.endpoint = opts?.endpoint;
  }
}

export function isRangeLimitError(error: unknown): boolean {
  if (!(error instanceof MetricsRpcError)) return false;
  const msg = error.message.toLowerCase();
  return (
    error.code === -32005 ||
    /block range/.test(msg) ||
    /range (is )?too (large|wide)/.test(msg) ||
    /greater than \d+ max/.test(msg) ||
    /more than \d+ (blocks|results)/.test(msg) ||
    /too many results/.test(msg) ||
    /limit exceeded/.test(msg) ||
    /response size/.test(msg)
  );
}

export function isRateLimitOrTransientError(error: unknown): boolean {
  if (!(error instanceof MetricsRpcError)) return true;
  if (error.httpStatus === 403 || error.httpStatus === 429 || (error.httpStatus !== undefined && error.httpStatus >= 500)) {
    return true;
  }
  if (error.code === -32016 || error.code === -32005) return true;
  const msg = error.message.toLowerCase();
  return /rate limit|timeout|abort|fetch failed|econnreset|socket|403|429|502|503|504/.test(msg);
}

/**
 * Server-side RPC URL order for X Layer metrics.
 * Prefers https://xlayerrpc.okx.com over https://rpc.xlayer.tech because
 * rpc.xlayer.tech frequently returns CloudFront 403s under bursty getLogs load.
 */
export function metricsRpcUrlsFor(chainKey: ChainKey): string[] {
  const chain = CHAINS[chainKey];
  const envUrls =
    chainKey === "mainnet"
      ? [
          process.env.METRICS_RPC_URL,
          process.env.NEXT_PUBLIC_XLAYER_RPC_URL,
          process.env.NEXT_PUBLIC_MAINNET_RPC_URL,
        ]
      : [process.env.METRICS_RPC_URL, process.env.NEXT_PUBLIC_TESTNET_RPC_URL];

  const ordered = [
    ...envUrls,
    chain.fallbackRpcUrl, // https://xlayerrpc.okx.com on mainnet
    chain.rpcUrl,         // https://rpc.xlayer.tech on mainnet
  ]
    .map((u) => (u || "").trim())
    .filter(Boolean);

  return [...new Set(ordered)];
}

export function toHexBlock(value: bigint): string {
  return "0x" + value.toString(16);
}

export type MetricsRpcClientOptions = {
  urls: string[];
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class MetricsRpcClient {
  private readonly urls: string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private preferred = 0;

  constructor(options: MetricsRpcClientOptions) {
    if (options.urls.length === 0) throw new Error("MetricsRpcClient requires at least one RPC URL");
    this.urls = [...options.urls];
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
  }

  private async callOnce<T>(url: string, method: string, params: unknown[]): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new MetricsRpcError(`HTTP ${response.status} from ${url}`, {
          httpStatus: response.status,
          endpoint: url,
        });
      }
      const body = (await response.json()) as {
        result?: T;
        error?: { code?: number; message?: string };
      };
      if (body.error) {
        throw new MetricsRpcError(body.error.message || "JSON-RPC error", {
          code: body.error.code,
          endpoint: url,
        });
      }
      if (body.result === undefined) {
        throw new MetricsRpcError(`Empty JSON-RPC result from ${url}`, { endpoint: url });
      }
      return body.result;
    } catch (error) {
      if (error instanceof MetricsRpcError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      throw new MetricsRpcError(`Transport error from ${url}: ${msg}`, { endpoint: url });
    } finally {
      clearTimeout(timer);
    }
  }

  async request<T>(
    method: string,
    params: unknown[],
    shouldFailFast: (err: MetricsRpcError) => boolean = () => false,
  ): Promise<T> {
    let lastError: MetricsRpcError | null = null;
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      for (let offset = 0; offset < this.urls.length; offset++) {
        const idx = (this.preferred + offset) % this.urls.length;
        const url = this.urls[idx]!;
        try {
          const result = await this.callOnce<T>(url, method, params);
          this.preferred = idx;
          return result;
        } catch (error) {
          const rpcErr = error instanceof MetricsRpcError ? error : new MetricsRpcError(String(error));
          if (shouldFailFast(rpcErr)) throw rpcErr;
          lastError = rpcErr;
        }
      }
      if (attempt < this.maxRetries - 1) {
        await this.sleep(Math.min(250 * 2 ** attempt, 2_000));
      }
    }
    throw lastError ?? new MetricsRpcError(`All RPC endpoints failed for ${method}`);
  }

  async getBlockNumber(): Promise<bigint> {
    const hex = await this.request<string>("eth_blockNumber", []);
    return BigInt(hex);
  }

  async getBlockTimestamp(blockNumber: bigint): Promise<number> {
    const block = await this.request<{ timestamp: string } | null>("eth_getBlockByNumber", [
      toHexBlock(blockNumber),
      false,
    ]);
    if (!block?.timestamp) return 0;
    return Number(BigInt(block.timestamp));
  }

  async ethCall(to: Address, data: `0x${string}`): Promise<`0x${string}`> {
    return this.request<`0x${string}`>("eth_call", [{ to, data }, "latest"]);
  }

  async multicall(
    calls: Array<{ target: Address; callData: `0x${string}` }>,
  ): Promise<Array<{ success: boolean; returnData: `0x${string}` }>> {
    if (calls.length === 0) return [];
    const CHUNK = 120;
    const starts: number[] = [];
    for (let i = 0; i < calls.length; i += CHUNK) starts.push(i);
    const parts = new Array<Array<{ success: boolean; returnData: `0x${string}` }>>(starts.length);
    let next = 0;
    // A few at a time: with thousands of launches one after the other takes longer than the request may.
    const worker = async () => {
      while (next < starts.length) {
        const n = next++;
        const slice = calls.slice(starts[n], starts[n]! + CHUNK);
        const data = encodeFunctionData({
          abi: metricsMulticall3Abi,
          functionName: "aggregate3",
          args: [slice.map((c) => ({ target: c.target, allowFailure: true, callData: c.callData }))],
        });
        const raw = await this.ethCall(MULTICALL3 as Address, data);
        parts[n] = decodeFunctionResult({ abi: metricsMulticall3Abi, functionName: "aggregate3", data: raw }) as Array<{
          success: boolean;
          returnData: `0x${string}`;
        }>;
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, starts.length) }, worker));
    return parts.flat();
  }

  async getLogs(filter: {
    fromBlock: bigint;
    toBlock: bigint;
    address?: Address | Address[];
    topics?: Array<string | string[] | null>;
  }): Promise<RawRpcLog[]> {
    const payload: Record<string, unknown> = {
      fromBlock: toHexBlock(filter.fromBlock),
      toBlock: toHexBlock(filter.toBlock),
    };
    if (filter.address) payload.address = filter.address;
    if (filter.topics) payload.topics = filter.topics;
    return this.request<RawRpcLog[]>("eth_getLogs", [payload], isRangeLimitError);
  }
}

export type AdaptiveScanOptions = {
  fromBlock: bigint;
  toBlock: bigint;
  addresses: Address[];
  /** Max blocks per getLogs request (X Layer enforces <= 100). */
  maxChunkSize?: bigint;
  /** Number of concurrent getLogs workers. */
  concurrency?: number;
  /** Scan newest-first so partial scans still cover recent/24h data first. */
  newestFirst?: boolean;
  /** Event signatures of interest. With very many addresses the node filters by these and the addresses are checked here. */
  eventTopics?: string[];
  /** Hard time budget in ms for serverless safety. */
  budgetMs?: number;
};

export type AdaptiveScanResult = {
  logs: RawRpcLog[];
  scannedFromBlock: bigint;
  scannedToBlock: bigint;
  hasScanned: boolean;
  complete: boolean;
  requests: number;
};

export function compareRawLogs(a: RawRpcLog, b: RawRpcLog): number {
  const blockDiff = BigInt(a.blockNumber) - BigInt(b.blockNumber);
  if (blockDiff !== 0n) return blockDiff < 0n ? -1 : 1;
  const txDiff = Number(BigInt(a.transactionIndex) - BigInt(b.transactionIndex));
  if (txDiff !== 0) return txDiff;
  return Number(BigInt(a.logIndex) - BigInt(b.logIndex));
}

/** Sending thousands of addresses with every request would cost hundreds of megabytes per scan. */
const MAX_FILTER_ADDRESSES = 300;

/**
 * Fetches logs across [fromBlock, toBlock] in adaptive chunks with bounded
 * concurrency, adaptive halving on range-limit errors, and a serverless time budget.
 * Tracks only the *contiguous* completed prefix of chunks so a budget cutoff with
 * concurrency > 1 never leaves an unscanned hole inside [scannedFromBlock, scannedToBlock].
 */
export async function scanLogsAdaptive(
  client: MetricsRpcClient,
  options: AdaptiveScanOptions,
): Promise<AdaptiveScanResult> {
  const { fromBlock, toBlock, addresses } = options;
  if (addresses.length === 0 || fromBlock > toBlock) {
    return {
      logs: [],
      scannedFromBlock: fromBlock,
      scannedToBlock: toBlock,
      hasScanned: false,
      complete: true,
      requests: 0,
    };
  }

  const maxChunk = options.maxChunkSize && options.maxChunkSize > 0n ? options.maxChunkSize : 100n;
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const newestFirst = options.newestFirst ?? true;
  const deadline = options.budgetMs ? Date.now() + options.budgetMs : Number.POSITIVE_INFINITY;

  const byTopic = addresses.length > MAX_FILTER_ADDRESSES && Boolean(options.eventTopics?.length);
  const filter = byTopic ? { topics: [options.eventTopics!] } : { address: addresses };
  const ours = new Set(addresses.map((a) => a.toLowerCase()));

  const ranges: Array<{ from: bigint; to: bigint }> = [];
  for (let cursor = fromBlock; cursor <= toBlock; cursor += maxChunk) {
    const end = cursor + maxChunk - 1n > toBlock ? toBlock : cursor + maxChunk - 1n;
    ranges.push({ from: cursor, to: end });
  }
  if (newestFirst) ranges.reverse();

  const completed = new Array<boolean>(ranges.length).fill(false);
  let cursorIdx = 0;
  let requests = 0;
  let hitBudget = false;
  const collected: RawRpcLog[] = [];

  async function fetchRangeAdaptive(from: bigint, to: bigint): Promise<{ logs: RawRpcLog[]; ok: boolean }> {
    if (Date.now() >= deadline) {
      hitBudget = true;
      return { logs: [], ok: false };
    }
    requests++;
    try {
      const batch = await client.getLogs({ fromBlock: from, toBlock: to, ...filter });
      return { logs: batch.filter((l) => !l.removed && (!byTopic || ours.has(l.address.toLowerCase()))), ok: true };
    } catch (error) {
      if (isRangeLimitError(error) && to > from) {
        const mid = from + (to - from) / 2n;
        const left = await fetchRangeAdaptive(from, mid);
        const right = await fetchRangeAdaptive(mid + 1n, to);
        return { logs: [...left.logs, ...right.logs], ok: left.ok && right.ok };
      }
      throw error;
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, ranges.length) }, async () => {
    while (cursorIdx < ranges.length) {
      if (Date.now() >= deadline) {
        hitBudget = true;
        break;
      }
      const idx = cursorIdx++;
      const range = ranges[idx]!;
      const res = await fetchRangeAdaptive(range.from, range.to);
      if (res.logs.length > 0) {
        collected.push(...res.logs);
      }
      if (res.ok) {
        completed[idx] = true;
      } else {
        hitBudget = true;
        break;
      }
    }
  });

  await Promise.all(workers);

  collected.sort(compareRawLogs);

  let contiguousCount = 0;
  while (contiguousCount < ranges.length && completed[contiguousCount]) {
    contiguousCount++;
  }

  const complete = !hitBudget && contiguousCount === ranges.length;
  if (contiguousCount === 0) {
    return {
      // Nothing is recorded as scanned, so no logs may be kept (they would be refetched later).
      logs: [],
      scannedFromBlock: toBlock + 1n,
      scannedToBlock: fromBlock - 1n,
      hasScanned: false,
      complete: false,
      requests,
    };
  }

  const scannedFromBlock = newestFirst
    ? ranges[contiguousCount - 1]!.from
    : ranges[0]!.from;
  const scannedToBlock = newestFirst
    ? ranges[0]!.to
    : ranges[contiguousCount - 1]!.to;

  // Workers can finish chunks past a hole, or one half of a split chunk, before the budget
  // runs out. Keep only logs inside the contiguous range recorded as scanned; anything else
  // is fetched again on the next scan and would otherwise be counted twice.
  const inRange = collected.filter((log) => {
    const bn = BigInt(log.blockNumber);
    return bn >= scannedFromBlock && bn <= scannedToBlock;
  });

  return {
    logs: inRange,
    scannedFromBlock,
    scannedToBlock,
    hasScanned: true,
    complete,
    requests,
  };
}
