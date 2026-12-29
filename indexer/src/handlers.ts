/**
 * Pure reducers for OKPad X Layer Mainnet (196) logs.
 * These functions do not talk to RPC. A runner feeds decoded events in chain order.
 */

export const DEPLOY_BLOCK = 79_743_789n;

export const CONTRACTS = {
  DirectLaunchFactory: "0x9f86ee6bfb1a2b2f987e50b1278bed04abc6571b",
  FeeRouter: "0x14489bc7ed406bb64c21632fb2a8b0c29c581ef1",
  LpLocker: "0x2b04be3ad0a6fef5fea96f23490d693c3d68529c",
  TaxRouter: "0x67f693f774667ee555c088ed2aa28c46cb969ba5",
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
