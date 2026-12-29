import type { Address } from "viem";

export type MetricsSummary = {
  volumeUsd: number | null;
  feesUsd: number | null;
  treasuryUsd: number | null;
  buybackUsd: number | null;
  creatorUsd: number | null;
  holderUsd: number | null;
  launchFeesUsd: number | null;
  launches: number;
  trades: number;
};

export type DailyMetricsRow = {
  date: string;
  volumeUsd: number | null;
  feesUsd: number | null;
  treasuryUsd: number | null;
  buybackUsd: number | null;
  creatorUsd: number | null;
  holderUsd: number | null;
  launches: number;
};

export type AssetMetricsRow = {
  symbol: string;
  address: string;
  fees: string;
  treasury: string;
  buybackReserve: string;
  feesUsd: number | null;
};

export type BuybackRecentItem = {
  txHash: string;
  timestamp: number;
  spent: string;
  spentSymbol: string;
  tokensBurned: string;
};

export type BuybackMetrics = {
  active: boolean;
  mainToken: string | null;
  reserveUsd: number | null;
  spentUsd: number | null;
  tokensBought: string;
  tokensBurned: string;
  percentSupplyBurned: number | null;
  recent: BuybackRecentItem[];
};

export type MetricsSplit = {
  feeBps: number;
  creatorBps: number;
  treasuryBps: number;
  buybackBps: number;
};

export type MetricsResponse = {
  updatedAt: string;
  totals: MetricsSummary;
  last24h: MetricsSummary;
  daily: DailyMetricsRow[];
  byAsset: AssetMetricsRow[];
  buyback: BuybackMetrics;
  split: MetricsSplit;
};

export type QuoteMeta = {
  address: Address;
  symbol: string;
  decimals: number;
  isNativeOkb: boolean;
};

export type TokenMetricsInfo = {
  address: Address;
  creator: Address;
  feeRecipient: Address;
  pool: Address;
  quote: Address;
  quoteDecimals: number;
  tokenIsToken0: boolean;
  extraTaxBps: number;
  createdAt: number;
  dividendPool: Address | null;
};

export type DividendPoolSnapshot = {
  launchToken: Address;
  pool: Address;
  rewardAsset: Address;
  totalReceived: bigint;
  totalClaimed: bigint;
  roundCount: bigint;
};

export type OnChainProtocolState = {
  latestBlock: bigint;
  latestTimestamp: number;
  launchFeeOKB: bigint;
  wokb: Address;
  mainToken: Address;
  mainTokenLocked: boolean;
  mainTokenDecimals: number;
  pendingBuybackOKB: bigint;
  pendingBuybackByQuote: Record<string, bigint>;
  totalOkbSpentOnBuybacks: bigint;
  totalMainTokenBurned: bigint;
  feeBps: number;
  creatorBps: number;
  treasuryBps: number;
  buybackBps: number;
  tokens: TokenMetricsInfo[];
  quotes: QuoteMeta[];
  dividendPools: DividendPoolSnapshot[];
};

export type DecodedFeeRoutedEvent = {
  kind: "okb" | "quote";
  token: Address;
  quote: Address;
  feeRecipient: Address;
  totalFee: bigint;
  creatorShare: bigint;
  treasuryShare: bigint;
  buybackShare: bigint;
  blockNumber: bigint;
  timestamp: number;
  txHash: `0x${string}`;
  logIndex: number;
};

export type DecodedSwapEvent = {
  pool: Address;
  token: Address;
  quote: Address;
  quoteVolume: bigint;
  blockNumber: bigint;
  timestamp: number;
  txHash: `0x${string}`;
  logIndex: number;
};

export type DecodedBuybackEvent = {
  kind: "okb" | "quote";
  quote: Address;
  spent: bigint;
  okbEquivalent: bigint;
  tokensBurned: bigint;
  blockNumber: bigint;
  timestamp: number;
  txHash: `0x${string}`;
  logIndex: number;
};

export type DecodedLaunchFeeEvent = {
  launchFeeOKB: bigint;
  blockNumber: bigint;
  timestamp: number;
};

export type DecodedDividendEvent = {
  pool: Address;
  launchToken: Address;
  rewardAsset: Address;
  kind: "synced" | "claimed";
  amount: bigint;
  blockNumber: bigint;
  timestamp: number;
  txHash: `0x${string}`;
  logIndex: number;
};

export type IndexedMetricsEvents = {
  feeRouted: DecodedFeeRoutedEvent[];
  swaps: DecodedSwapEvent[];
  buybacks: DecodedBuybackEvent[];
  launchFeeUpdates: DecodedLaunchFeeEvent[];
  dividendEvents: DecodedDividendEvent[];
  scannedFromBlock: bigint;
  scannedToBlock: bigint;
  completeHistory: boolean;
};

export type MetricsComputeInput = {
  state: OnChainProtocolState;
  events: IndexedMetricsEvents;
  /** Map from lowercase quote address (and "okb" for native OKB) to USD price. */
  usdPricesByAddress: Record<string, number>;
  nowMs: number;
};
