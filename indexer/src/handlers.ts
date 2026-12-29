/**
 * Pure reducers for OKPad X Layer Mainnet (196) logs.
 * These functions do not talk to RPC. A runner feeds decoded events in chain order.
 */

export const DEPLOY_BLOCK = 79_733_501n;

export const CONTRACTS = {
  DirectLaunchFactory: "0x6312f9f362d13fc18b1cd38adecf451175b55b74",
  FeeRouter: "0x29af442e4b6eb624b5d32e96ac6c76c7dc911a87",
  LpLocker: "0xa4863cafbd7b000920481de217a37bf024d1ad30",
  TaxRouter: "0xb3f5400d5af6ae431d3a4783f34ec7b24ad2b3ed",
} as const;

export interface TokenRecord {
  id: string;
  creator: string;
  feeRecipient: string;
  pool: string;
  positionId: bigint;
  quote: string;
  startingMc: bigint;
  extraTaxBps: number;
  name: string;
  symbol: string;
  metadataURI: string;
  launchedAtBlock: bigint;
  launchTx: string;
  lpLocked: boolean;
}

export interface FeeRouteRecord {
  id: string;
  token: string;
  feeRecipient: string;
  quote: string | null;
  totalFee: bigint;
  creatorShare: bigint;
  treasuryShare: bigint;
  buybackShare: bigint;
  blockNumber: bigint;
  txHash: string;
}

export interface IndexerState {
  tokens: Map<string, TokenRecord>;
  feeRoutes: FeeRouteRecord[];
  feeRoutedOkb: bigint;
  buybackOkb: bigint;
}

export function createState(): IndexerState {
  return {
    tokens: new Map(),
    feeRoutes: [],
    feeRoutedOkb: 0n,
    buybackOkb: 0n,
  };
}

function key(address: string): string {
  return address.toLowerCase();
}

export function handleTokenLaunched(
  state: IndexerState,
  event: {
    token: string;
    creator: string;
    feeRecipient: string;
    pool: string;
    positionId: bigint;
    startingMcOkb: bigint;
    name: string;
    symbol: string;
    metadataURI: string;
    blockNumber: bigint;
    txHash: string;
  },
): void {
  const id = key(event.token);
  const existing = state.tokens.get(id);
  state.tokens.set(id, {
    id,
    creator: key(event.creator),
    feeRecipient: key(event.feeRecipient),
    pool: key(event.pool),
    positionId: event.positionId,
    quote: existing?.quote ?? "",
    startingMc: existing?.startingMc ?? event.startingMcOkb,
    extraTaxBps: existing?.extraTaxBps ?? 0,
    name: event.name,
    symbol: event.symbol,
    metadataURI: event.metadataURI,
    launchedAtBlock: event.blockNumber,
    launchTx: event.txHash.toLowerCase(),
    lpLocked: existing?.lpLocked ?? false,
  });
}

export function handleQuotedLaunch(
  state: IndexerState,
  event: { token: string; quote: string; startingMc: bigint; extraTaxBps: number },
): void {
  const id = key(event.token);
  const existing = state.tokens.get(id);
  if (!existing) {
    throw new Error(`QuotedLaunch for unknown token ${id}`);
  }
  existing.quote = key(event.quote);
  existing.startingMc = event.startingMc;
  existing.extraTaxBps = event.extraTaxBps;
}

export function handlePositionLocked(
  state: IndexerState,
  event: { token: string; tokenId: bigint },
): void {
  const id = key(event.token);
  const existing = state.tokens.get(id);
  if (!existing) {
    throw new Error(`PositionLocked for unknown token ${id}`);
  }
  if (existing.positionId !== event.tokenId) {
    throw new Error(`PositionLocked tokenId mismatch for ${id}`);
  }
  existing.lpLocked = true;
}

function assertSplit(totalFee: bigint, creatorShare: bigint, treasuryShare: bigint, buybackShare: bigint): void {
  if (creatorShare + treasuryShare + buybackShare !== totalFee) {
    throw new Error("fee split does not conserve the routed amount");
  }
  const treasuryExpected = (totalFee * 1_000n) / 10_000n;
  const buybackExpected = (totalFee * 2_000n) / 10_000n;
  if (treasuryShare !== treasuryExpected || buybackShare !== buybackExpected) {
    throw new Error("fee split is not the 70/10/20 FeeRouter split");
  }
}

export function handleFeeRouted(
  state: IndexerState,
  event: {
    token: string;
    feeRecipient: string;
    totalFee: bigint;
    creatorShare: bigint;
    treasuryShare: bigint;
    buybackShare: bigint;
    blockNumber: bigint;
    txHash: string;
    logIndex: number;
  },
): void {
  assertSplit(event.totalFee, event.creatorShare, event.treasuryShare, event.buybackShare);
  state.feeRoutes.push({
    id: `${event.txHash.toLowerCase()}-${event.logIndex}`,
    token: key(event.token),
    feeRecipient: key(event.feeRecipient),
    quote: null,
    totalFee: event.totalFee,
    creatorShare: event.creatorShare,
    treasuryShare: event.treasuryShare,
    buybackShare: event.buybackShare,
    blockNumber: event.blockNumber,
    txHash: event.txHash.toLowerCase(),
  });
  state.feeRoutedOkb += event.totalFee;
  state.buybackOkb += event.buybackShare;
}

export function handleQuoteFeeRouted(
  state: IndexerState,
  event: {
    token: string;
    quote: string;
    feeRecipient: string;
    totalFee: bigint;
    creatorShare: bigint;
    treasuryShare: bigint;
    buybackShare: bigint;
    blockNumber: bigint;
    txHash: string;
    logIndex: number;
  },
): void {
  assertSplit(event.totalFee, event.creatorShare, event.treasuryShare, event.buybackShare);
  state.feeRoutes.push({
    id: `${event.txHash.toLowerCase()}-${event.logIndex}`,
    token: key(event.token),
    feeRecipient: key(event.feeRecipient),
    quote: key(event.quote),
    totalFee: event.totalFee,
    creatorShare: event.creatorShare,
    treasuryShare: event.treasuryShare,
    buybackShare: event.buybackShare,
    blockNumber: event.blockNumber,
    txHash: event.txHash.toLowerCase(),
  });
}
