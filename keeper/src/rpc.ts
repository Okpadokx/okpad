/**
 * JSON-RPC client for the keeper: multi-endpoint failover, timeouts, exponential
 * backoff with jitter, and Retry-After support for rate limits (HTTP 429).
 *
 * Read methods may be retried freely. Write methods (eth_sendRawTransaction) are
 * retried only across endpoints when the failure is transport-level or a rate
 * limit; a node-level error is returned to the caller, which decides what to do
 * (see tx.ts, which treats "already known" / "nonce too low" as pending).
 */

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly endpoint?: string,
    readonly httpStatus?: number,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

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

export interface RpcClientOptions {
  urls: string[];
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  fetchFn?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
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

/** Exponential backoff with full jitter: delay in [base*2^attempt/2, base*2^attempt]. */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, random: () => number = Math.random): number {
  const exp = Math.min(baseMs * 2 ** attempt, maxMs);
  return Math.floor(exp / 2 + random() * (exp / 2));
}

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
    error.code === -32005 ||
    (error.code === -32602 && /range|max|limit|blocks/.test(message))
  );
}

/** Errors that mean "this request can never succeed as-is" (revert, bad params). */
export function isExecutionError(error: RpcError): boolean {
  if (error.code === 3) return true; // execution reverted
  const m = error.message.toLowerCase();
  return /execution reverted|revert|invalid opcode|out of gas/.test(m);
}

export class RpcClient {
  private readonly urls: string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly log: (message: string) => void;
  private preferred = 0;
  readonly stats = { requests: 0, failovers: 0, retries: 0, rateLimited: 0 };

  constructor(options: RpcClientOptions) {
    if (options.urls.length === 0) throw new Error("RpcClient requires at least one URL");
    this.urls = [...options.urls];
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 5;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
    this.maxBackoffMs = options.maxBackoffMs ?? 15_000;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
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
        const retryAfter = response.headers?.get?.("retry-after");
        let parsedCode: number | undefined;
        let parsedMsg = "";
        let parsedData: unknown = retryAfter ? { retryAfter } : undefined;
        try {
          const text = await response.text();
          if (text) {
            try {
              const j = JSON.parse(text) as {
                code?: number;
                message?: string;
                data?: unknown;
                error?: { code?: number; message?: string; data?: unknown };
              };
              const errObj = j.error ?? j;
              if (typeof errObj.code === "number") parsedCode = errObj.code;
              if (typeof errObj.message === "string" && errObj.message) parsedMsg = errObj.message;
              if (errObj.data !== undefined && !retryAfter) parsedData = errObj.data;
            } catch {
              parsedMsg = text.slice(0, 200);
            }
          }
        } catch {
          // Ignore body read failures on error responses.
        }
        const detail = parsedMsg ? `: ${parsedMsg}` : "";
        throw new RpcError(
          `HTTP ${response.status} from ${url}${retryAfter ? ` (retry-after ${retryAfter})` : ""}${detail}`,
          parsedCode,
          url,
          response.status,
          parsedData,
        );
      }
      const body = (await response.json()) as JsonRpcResponse<T>;
      if (body.error) {
        throw new RpcError(body.error.message, body.error.code, url, undefined, body.error.data);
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
   * Send a request. Tries the preferred endpoint first, then the others, with
   * exponential backoff between rounds. `isFinalError` marks errors returned
   * immediately (reverts, log range limits).
   */
  async request<T>(
    method: string,
    params: unknown[],
    isFinalError: (error: RpcError) => boolean = isExecutionError,
  ): Promise<T> {
    const errors: RpcError[] = [];
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      let retryAfterMs = 0;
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
          return result;
        } catch (error) {
          const rpcError = error instanceof RpcError ? error : new RpcError(String(error));
          if (isFinalError(rpcError)) throw rpcError;
          if (rpcError.httpStatus === 429) {
            this.stats.rateLimited++;
            const ra = Number((rpcError.data as { retryAfter?: string } | undefined)?.retryAfter);
            if (Number.isFinite(ra) && ra > 0) retryAfterMs = Math.max(retryAfterMs, Math.min(ra * 1000, 60_000));
          }
          errors.push(rpcError);
        }
      }
      if (attempt < this.maxRetries - 1) {
        this.stats.retries++;
        const delay = Math.max(retryAfterMs, backoffDelay(attempt, this.baseBackoffMs, this.maxBackoffMs, this.random));
        this.log(`rpc ${method} failed on all endpoints; retrying in ${delay}ms`);
        await this.sleep(delay);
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

  async getBlockHash(blockNumber: bigint): Promise<string | null> {
    const block = await this.request<{ hash: string } | null>("eth_getBlockByNumber", [toHex(blockNumber), false]);
    return block?.hash ?? null;
  }

  async getBalance(address: string, block: bigint | "latest" = "latest"): Promise<bigint> {
    return BigInt(await this.request<string>("eth_getBalance", [address, block === "latest" ? "latest" : toHex(block)]));
  }

  async getCode(address: string, block: bigint | "latest" = "latest"): Promise<string> {
    return this.request<string>("eth_getCode", [address, block === "latest" ? "latest" : toHex(block)]);
  }

  async getGasPrice(): Promise<bigint> {
    return BigInt(await this.request<string>("eth_gasPrice", []));
  }

  async getTransactionCount(address: string, tag: "latest" | "pending"): Promise<bigint> {
    return BigInt(await this.request<string>("eth_getTransactionCount", [address, tag]));
  }

  async call(tx: { to: string; data: string; from?: string }, block: bigint | "latest" = "latest"): Promise<string> {
    return this.request<string>("eth_call", [tx, block === "latest" ? "latest" : toHex(block)]);
  }

  async estimateGas(tx: { to: string; data: string; from?: string; value?: string }): Promise<bigint> {
    return BigInt(await this.request<string>("eth_estimateGas", [tx]));
  }

  async sendRawTransaction(raw: string): Promise<string> {
    // Node errors such as "nonce too low" are final here; tx.ts interprets them.
    return this.request<string>("eth_sendRawTransaction", [raw], (e) => e.httpStatus === undefined && !/transport/i.test(e.message));
  }

  async getTransactionReceipt(hash: string): Promise<RpcReceipt | null> {
    return this.request<RpcReceipt | null>("eth_getTransactionReceipt", [hash]);
  }

  async getTransaction(hash: string): Promise<{ hash: string } | null> {
    return this.request<{ hash: string } | null>("eth_getTransactionByHash", [hash]);
  }

  async getLogs(filter: {
    fromBlock: bigint;
    toBlock: bigint;
    address: string | string[];
    topics?: (string | string[] | null)[];
  }): Promise<RpcLog[]> {
    const params: Record<string, unknown> = {
      fromBlock: toHex(filter.fromBlock),
      toBlock: toHex(filter.toBlock),
      address: filter.address,
    };
    if (filter.topics) params.topics = filter.topics;
    return this.request<RpcLog[]>("eth_getLogs", [params], (e) => isRangeLimitError(e) || isExecutionError(e) || e.code === -32602);
  }
}

export interface RpcReceipt {
  transactionHash: string;
  status: string;
  blockNumber: string;
  gasUsed: string;
  effectiveGasPrice?: string;
}
