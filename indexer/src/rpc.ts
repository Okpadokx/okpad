/**
 * Minimal JSON-RPC client with multi-endpoint failover, timeouts, and retries.
 * Read-only: only eth_chainId, eth_blockNumber, eth_getBlockByNumber and eth_getLogs are used.
 */

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  removed?: boolean;
}

export interface RpcBlock {
  number: string;
  hash: string;
  timestamp: string;
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly endpoint?: string,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

/** Error raised when every endpoint failed for a request. */
export class AllEndpointsFailedError extends RpcError {
  constructor(
    message: string,
    readonly errors: RpcError[],
  ) {
    super(message);
    this.name = "AllEndpointsFailedError";
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface RpcClientOptions {
  urls: string[];
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

interface JsonRpcResponse<T> {
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function toHex(value: bigint): string {
  return "0x" + value.toString(16);
}

export class RpcClient {
  private readonly urls: string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (message: string) => void;
  /** Index of the endpoint that served the last successful request; tried first next time. */
  private preferred = 0;
  readonly stats = { requests: 0, failovers: 0, retries: 0, byEndpoint: {} as Record<string, number> };

  constructor(options: RpcClientOptions) {
    if (options.urls.length === 0) throw new Error("RpcClient requires at least one URL");
    this.urls = [...options.urls];
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 4;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (() => {});
  }

  get endpoints(): readonly string[] {
    return this.urls;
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
        throw new RpcError(`HTTP ${response.status} from ${url}`, response.status, url);
      }
      const body = (await response.json()) as JsonRpcResponse<T>;
      if (body.error) {
        throw new RpcError(body.error.message, body.error.code, url);
      }
      if (body.result === undefined) {
        throw new RpcError(`Empty JSON-RPC response from ${url}`, undefined, url);
      }
      return body.result;
    } catch (error) {
      if (error instanceof RpcError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new RpcError(`Transport error from ${url}: ${message}`, undefined, url);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Send a request. Tries the preferred endpoint first, then the others.
   * `isFinalError` lets callers mark errors (e.g. range limits) that should be
   * returned immediately instead of retried on other endpoints.
   */
  async request<T>(
    method: string,
    params: unknown[],
    isFinalError: (error: RpcError) => boolean = () => false,
  ): Promise<T> {
    const errors: RpcError[] = [];
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      for (let offset = 0; offset < this.urls.length; offset++) {
        const index = (this.preferred + offset) % this.urls.length;
        const url = this.urls[index]!;
        this.stats.requests++;
        try {
          const result = await this.callOnce<T>(url, method, params);
          if (index !== this.preferred) {
            this.stats.failovers++;
            this.log(`rpc failover -> ${url}`);
          }
          this.preferred = index;
          this.stats.byEndpoint[url] = (this.stats.byEndpoint[url] ?? 0) + 1;
          return result;
        } catch (error) {
          const rpcError = error instanceof RpcError ? error : new RpcError(String(error));
          if (isFinalError(rpcError)) throw rpcError;
          errors.push(rpcError);
        }
      }
      if (attempt < this.maxRetries - 1) {
        this.stats.retries++;
        await this.sleep(Math.min(500 * 2 ** attempt, 4_000));
      }
    }
    const summary = errors.slice(-this.urls.length).map((e) => e.message).join("; ");
    throw new AllEndpointsFailedError(`All RPC endpoints failed for ${method}: ${summary}`, errors);
  }

  async chainId(): Promise<number> {
    return Number(BigInt(await this.request<string>("eth_chainId", [])));
  }

  async blockNumber(): Promise<bigint> {
    return BigInt(await this.request<string>("eth_blockNumber", []));
  }

  async getBlock(blockNumber: bigint): Promise<RpcBlock | null> {
    return this.request<RpcBlock | null>("eth_getBlockByNumber", [toHex(blockNumber), false]);
  }

  async getLogs(filter: { fromBlock: bigint; toBlock: bigint; address: string[] }): Promise<RpcLog[]> {
    return this.request<RpcLog[]>(
      "eth_getLogs",
      [
        {
          fromBlock: toHex(filter.fromBlock),
          toBlock: toHex(filter.toBlock),
          address: filter.address,
        },
      ],
      isRangeLimitError,
    );
  }
}

/** True when an RPC error indicates the requested block range (or result set) is too large. */
export function isRangeLimitError(error: RpcError): boolean {
  const message = error.message.toLowerCase();
  return (
    /block range/.test(message) ||
    /range (is )?too (large|wide)/.test(message) ||
    /more than \d+ (blocks|results)/.test(message) ||
    /query (returned|timeout|exceed)/.test(message) ||
    /limit exceeded/.test(message) ||
    /response size/.test(message) ||
    /too many results/.test(message) ||
    error.code === -32005
  );
}
