/**
 * Shared public types for @okpad/sdk.
 * Canonical definitions live next to the modules that use them and are re-exported here.
 */
export type { Address } from "./addresses.js";
export type { QuoteKind, QuotePreset, QuoteHop, QuoteAsset } from "./quotes.js";
export type { FeeSplit, LaunchParamsInput, ValidationResult } from "./math.js";
export type { CallPayload, LaunchQuotedCallArgs, ProtocolSnapshot } from "./client.js";
export type {
  DividendModeResolution,
  DividendReadOptions,
  DividendPoolStateOptions,
  DividendPoolLookup,
  DividendAssetSnapshot,
  DividendPoolState,
} from "./dividends.js";
export type {
  MarketDataErrorCode,
  MarketStatsOptions,
  PoolWindowTxns,
  LivePoolMarketStats,
  LivePoolTrade,
} from "./market.js";

export interface PresetRange {
  readonly preset: 0 | 1 | 2;
  readonly tokenIsToken0: boolean;
  readonly tickLower: number;
  readonly tickUpper: number;
  readonly sqrtPriceX96: bigint;
}
