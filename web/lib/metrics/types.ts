import type { Address } from "viem";

export type MetricsSummary = {
  volumeUsd: number | null;
  feesUsd: number | null;
  /** Treasury share of trading fees only (excludes launchFeesUsd). */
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
  /** Launch fees paid on this day (included in daily revenue, matching headline revenue). */
  launchFeesUsd: number | null;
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
  /** Percent of original 1B supply sent to the burn address (0x...dEaD). */
  percentSupplyBurned: number | null;
  /** Circulating supply excluding the 0x...dEaD burn address balance. */
  circulatingSupply: string | null;
  recent: BuybackRecentItem[];
};

export type MetricsSplit = {
  feeBps: number;
  creatorBps: number;
  treasuryBps: number;
  buybackBps: number;
};

export type MetricsStorageKind = "kv" | "file" | "memory" | "snapshot";

export type MetricsCoverage = {
  complete: boolean;
  fromBlock: string;
  toBlock: string;
  deployBlock: string;
  latestBlock: string;
  scannedBlocks: number;
  totalBlocks: number;
  /** Blocks read, for the contracts that answered. */
  percentScanned: number;
  /** Contracts that did not answer, such as "V1.5 contracts". The totals leave them out. */
  missingContracts: string[];
  /** Launches whose details could not be read, so they are not in the totals. */
  unreadTokens: number;
  storage: MetricsStorageKind;
  note: string | null;
};

export type ProofTx = {
  txHash: string;
  amount: string;
  blockNumber: string;
};

export type ProofQuoteAmount = {
  symbol: string;
  address: string;
  amount: string;
};

export type ProofVersion = {
  version: string;
  factory: string;
  feeRouter: string;
  buybackOkb: string;
  tokensBurned: string;
  mainToken: string | null;
  mainTokenDecimals: number;
  burns: ProofTx[];
  holderPayoutOkb: string;
  holderPayouts: ProofTx[];
  treasuryOkb: string;
  creatorOkb: string;
  treasuryQuote: ProofQuoteAmount[];
  creatorQuote: ProofQuoteAmount[];
};

export type ProofReport = {
  versions: ProofVersion[];
};

export type MetricsResponse = {
  updatedAt: string;
  totals: MetricsSummary;
  last24h: MetricsSummary;
  daily: DailyMetricsRow[];
  byAsset: AssetMetricsRow[];
  buyback: BuybackMetrics;
  split: MetricsSplit;
  coverage: MetricsCoverage;
  proof: ProofReport;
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
  mainTokenTotalSupply?: bigint;
  mainTokenDeadBalance?: bigint;
  pendingBuybackOKB: bigint;
  pendingBuybackByQuote: Record<string, bigint>;
  totalOkbSpentOnBuybacks: bigint;
  totalMainTokenBurned: bigint;
  /** Lifetime OKB credited to the treasury. Absent on older fixtures. */
  totalTreasuryFeesAccrued?: bigint;
  /** Lifetime OKB credited as the creator share. Absent on older fixtures. */
  totalCreatorFeesAccrued?: bigint;
  feeBps: number;
  creatorBps: number;
  treasuryBps: number;
  buybackBps: number;
  tokens: TokenMetricsInfo[];
  /** Launches the factory counts that are missing from `tokens`. */
  unreadTokens?: number;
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

export type SwapDailyRollup = {
  date: string;
  token: string;
  quote: string;
  quoteVolume: bigint;
  trades: number;
};

export type IndexedMetricsEvents = {
  feeRouted: DecodedFeeRoutedEvent[];
  swaps: DecodedSwapEvent[];
  buybacks: DecodedBuybackEvent[];
  launchFeeUpdates: DecodedLaunchFeeEvent[];
  dividendEvents: DecodedDividendEvent[];
  /** Daily swap totals for older swaps that are no longer stored raw. */
  swapRollups?: SwapDailyRollup[];
  scannedFromBlock: bigint;
  scannedToBlock: bigint;
  deployBlock?: bigint;
  completeHistory: boolean;
  storageKind?: MetricsStorageKind;
};

/** One set of contracts: what it says now, and what it logged. */
export type MetricsPart = {
  state: OnChainProtocolState;
  events: IndexedMetricsEvents;
  suite?: { label: string; legacy: boolean; factory: string; feeRouter: string };
};

export type MetricsComputeInput = MetricsPart & {
  /** Other sets of contracts whose activity counts too. */
  others?: readonly MetricsPart[];
  /** Contracts that could not be read. */
  missingContracts?: readonly string[];
  /** Map from lowercase quote address (and "okb" for native OKB) to USD price. */
  usdPricesByAddress: Record<string, number>;
  nowMs: number;
  /** Internal testing/reconciliation only; production always hides pre-launch verification tokens. */
  includeHiddenTokens?: boolean;
};
