import { getAddress, isAddress } from "viem";
import { XLAYER_MAINNET_CHAIN_ID, type Address } from "./addresses.js";

/** GeckoTerminal public API base for X Layer Mainnet (Chain 196). */
export const GECKOTERMINAL_XLAYER_API_BASE =
  "https://api.geckoterminal.com/api/v2/networks/x-layer" as const;

export const DEFAULT_MARKET_TIMEOUT_MS = 8_000;

export type MarketDataErrorCode =
  | "INVALID_ADDRESS"
  | "TIMEOUT"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "INVALID_RESPONSE";

export class MarketDataError extends Error {
  readonly code: MarketDataErrorCode;
  readonly status?: number;

  constructor(code: MarketDataErrorCode, message: string, status?: number) {
    super(message);
    this.name = "MarketDataError";
    this.code = code;
    this.status = status;
  }
}

export interface MarketStatsOptions {
  /** Override GeckoTerminal network API base URL (defaults to X Layer Mainnet). */
  apiBaseUrl?: string;
  /** Request timeout in milliseconds (defaults to 8000). */
  timeoutMs?: number;
  /** Optional custom fetch implementation (useful for unit tests or custom transports). */
  fetchImpl?: typeof fetch;
}

export interface PoolWindowTxns {
  readonly buys: number;
  readonly sells: number;
  readonly total: number;
  readonly buyers: number;
  readonly sellers: number;
  readonly uniqueTraders: number;
}

export interface LivePoolMarketStats {
  readonly source: "geckoterminal";
  readonly network: "x-layer";
  readonly chainId: typeof XLAYER_MAINNET_CHAIN_ID;
  readonly poolAddress: Address;
  readonly name: string | null;
  readonly poolName: string | null;
  readonly baseTokenAddress: Address | null;
  readonly quoteTokenAddress: Address | null;
  readonly priceUsd: number | null;
  readonly priceNative: number | null;
  readonly quoteTokenPriceUsd: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly reserveUsd: number | null;
  readonly volume24hUsd: number;
  readonly priceChange24hPct: number | null;
  readonly priceChange1hPct: number | null;
  readonly priceChange6hPct: number | null;
  readonly txns24h: PoolWindowTxns;
  readonly poolCreatedAt: string | null;
  readonly fetchedAt: string;
}

export interface LivePoolTrade {
  readonly txHash: string;
  readonly blockNumber: number | null;
  readonly blockTimestamp: string | null;
  readonly kind: "buy" | "sell" | "unknown";
  readonly volumeUsd: number | null;
  readonly priceFromInUsd: number | null;
  readonly priceToInUsd: number | null;
  readonly fromTokenAmount: string | null;
  readonly toTokenAmount: string | null;
  readonly txFromAddress: string | null;
}

function parseOptionalNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseNonNegativeInt(value: unknown): number {
  const parsed = parseOptionalNumber(value);
  if (parsed === null || parsed < 0) return 0;
  return Math.trunc(parsed);
}

function parseRelationshipAddress(id: unknown): Address | null {
  if (typeof id !== "string") return null;
  const idx = id.lastIndexOf("_");
  const candidate = idx >= 0 ? id.slice(idx + 1) : id;
  return isAddress(candidate, { strict: false }) ? getAddress(candidate) : null;
}

function normalizePoolAddress(poolAddress: string): Address {
  if (typeof poolAddress !== "string" || !isAddress(poolAddress, { strict: false })) {
    throw new MarketDataError(
      "INVALID_ADDRESS",
      `poolAddress must be a valid 0x-prefixed EVM address, got: ${String(poolAddress)}`,
    );
  }
  return getAddress(poolAddress);
}

async function fetchJsonWithTimeout(
  url: string,
  options?: MarketStatsOptions,
): Promise<Record<string, unknown>> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new MarketDataError("UPSTREAM_ERROR", "No fetch implementation available in this runtime");
  }
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MARKET_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive finite number");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json;version=20230302" },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new MarketDataError(
        "TIMEOUT",
        `Market data request timed out after ${timeoutMs}ms`,
      );
    }
    throw new MarketDataError(
      "UPSTREAM_ERROR",
      `Market data network error: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404) {
    throw new MarketDataError("NOT_FOUND", "Pool not found on GeckoTerminal X Layer", 404);
  }
  if (response.status === 429) {
    throw new MarketDataError(
      "RATE_LIMITED",
      "GeckoTerminal API rate limit reached; retry shortly",
      429,
    );
  }
  if (!response.ok) {
    throw new MarketDataError(
      "UPSTREAM_ERROR",
      `GeckoTerminal API returned HTTP ${response.status}`,
      response.status,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MarketDataError("INVALID_RESPONSE", "GeckoTerminal API returned non-JSON body", response.status);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new MarketDataError("INVALID_RESPONSE", "GeckoTerminal API returned unexpected JSON shape", response.status);
  }
  return body as Record<string, unknown>;
}

/**
 * Fetch live 24h market stats (USD volume, 24h % change, txns, and latest price) for an X Layer
 * Uniswap V3 pool from GeckoTerminal with timeout and structured error handling.
 */
export async function getLivePoolMarketStats(
  poolAddress: Address | string,
  options?: MarketStatsOptions,
): Promise<LivePoolMarketStats> {
  const checksumPool = normalizePoolAddress(poolAddress);
  const baseUrl = (options?.apiBaseUrl ?? GECKOTERMINAL_XLAYER_API_BASE).replace(/\/+$/, "");
  const url = `${baseUrl}/pools/${checksumPool.toLowerCase()}`;

  const payload = await fetchJsonWithTimeout(url, options);
  const data = payload.data as Record<string, unknown> | undefined;
  const attrs = data?.attributes as Record<string, unknown> | undefined;
  if (!data || !attrs || typeof attrs !== "object") {
    throw new MarketDataError(
      "INVALID_RESPONSE",
      "GeckoTerminal pool response missing data.attributes",
    );
  }

  const priceChanges = (attrs.price_change_percentage ?? {}) as Record<string, unknown>;
  const volumes = (attrs.volume_usd ?? {}) as Record<string, unknown>;
  const transactions = (attrs.transactions ?? {}) as Record<string, unknown>;
  const h24Txns = (transactions.h24 ?? {}) as Record<string, unknown>;
  const rels = (data.relationships ?? {}) as Record<string, unknown>;
  const baseRel = (rels.base_token as Record<string, unknown> | undefined)?.data as
    | Record<string, unknown>
    | undefined;
  const quoteRel = (rels.quote_token as Record<string, unknown> | undefined)?.data as
    | Record<string, unknown>
    | undefined;

  const buys = parseNonNegativeInt(h24Txns.buys);
  const sells = parseNonNegativeInt(h24Txns.sells);

  return {
    source: "geckoterminal",
    network: "x-layer",
    chainId: XLAYER_MAINNET_CHAIN_ID,
    poolAddress: checksumPool,
    name: typeof attrs.name === "string" ? attrs.name : null,
    poolName: typeof attrs.pool_name === "string" ? attrs.pool_name : null,
    baseTokenAddress: parseRelationshipAddress(baseRel?.id),
    quoteTokenAddress: parseRelationshipAddress(quoteRel?.id),
    priceUsd: parseOptionalNumber(attrs.base_token_price_usd),
    priceNative: parseOptionalNumber(attrs.base_token_price_native_currency),
    quoteTokenPriceUsd: parseOptionalNumber(attrs.quote_token_price_usd),
    fdvUsd: parseOptionalNumber(attrs.fdv_usd),
    marketCapUsd: parseOptionalNumber(attrs.market_cap_usd),
    reserveUsd: parseOptionalNumber(attrs.reserve_in_usd),
    volume24hUsd: parseOptionalNumber(volumes.h24) ?? 0,
    priceChange24hPct: parseOptionalNumber(priceChanges.h24),
    priceChange1hPct: parseOptionalNumber(priceChanges.h1),
    priceChange6hPct: parseOptionalNumber(priceChanges.h6),
    txns24h: {
      buys,
      sells,
      total: buys + sells,
      buyers: parseNonNegativeInt(h24Txns.buyers),
      sellers: parseNonNegativeInt(h24Txns.sellers),
      uniqueTraders: parseNonNegativeInt(h24Txns.unique_traders),
    },
    poolCreatedAt: typeof attrs.pool_created_at === "string" ? attrs.pool_created_at : null,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fetch recent trades for an X Layer pool from GeckoTerminal.
 */
export async function getLivePoolRecentTrades(
  poolAddress: Address | string,
  options?: MarketStatsOptions,
): Promise<LivePoolTrade[]> {
  const checksumPool = normalizePoolAddress(poolAddress);
  const baseUrl = (options?.apiBaseUrl ?? GECKOTERMINAL_XLAYER_API_BASE).replace(/\/+$/, "");
  const url = `${baseUrl}/pools/${checksumPool.toLowerCase()}/trades`;

  const payload = await fetchJsonWithTimeout(url, options);
  const rows = payload.data;
  if (!Array.isArray(rows)) {
    throw new MarketDataError(
      "INVALID_RESPONSE",
      "GeckoTerminal trades response missing data array",
    );
  }

  return rows.map((row): LivePoolTrade => {
    const attrs = ((row as Record<string, unknown>)?.attributes ?? {}) as Record<string, unknown>;
    const rawKind = attrs.kind;
    const kind = rawKind === "buy" || rawKind === "sell" ? rawKind : "unknown";
    return {
      txHash: typeof attrs.tx_hash === "string" ? attrs.tx_hash : "",
      blockNumber: parseOptionalNumber(attrs.block_number),
      blockTimestamp: typeof attrs.block_timestamp === "string" ? attrs.block_timestamp : null,
      kind,
      volumeUsd: parseOptionalNumber(attrs.volume_in_usd),
      priceFromInUsd: parseOptionalNumber(attrs.price_from_in_usd),
      priceToInUsd: parseOptionalNumber(attrs.price_to_in_usd),
      fromTokenAmount: typeof attrs.from_token_amount === "string" ? attrs.from_token_amount : null,
      toTokenAmount: typeof attrs.to_token_amount === "string" ? attrs.to_token_amount : null,
      txFromAddress: typeof attrs.tx_from_address === "string" ? attrs.tx_from_address : null,
    };
  });
}
