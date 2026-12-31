import type { Address } from "viem";
import type { BrandWarning } from "./brandWarning.ts";
import type { FeeRouterState, TokenRow } from "./rpc";
import { noteOfficialToken } from "./impersonation.ts";
import { cleanDisplayText } from "./tokenText.ts";
import { V1_5_SUITE } from "./suites.ts";

export type SnapshotToken = Omit<
  TokenRow,
  | "createdAt"
  | "positionId"
  | "lpNftTokenId"
  | "startingMcOkb"
  | "startingMc"
  | "totalSupply"
  | "price"
  | "marketCap"
  | "volumeOkb"
  | "liquidity"
  | "poolQuoteBalance"
  | "poolTokenBalance"
  | "quoteUsd"
  | "priceUsd"
  | "marketCapUsd"
  | "volume24hUsd"
  | "priceChange24hPct"
  | "txns24h"
> & {
  quoteUsd: string;
  priceUsd: string;
  marketCapUsd: string;
  volume24hUsd: string;
  priceChange24hPct: string | null;
  txns24h: { buys: number; sells: number };
  createdAt: string;
  positionId: string;
  lpNftTokenId: string;
  startingMcOkb: string;
  startingMc: string;
  totalSupply: string;
  price: string;
  marketCap: string;
  volumeOkb: string;
  liquidity: string;
  poolQuoteBalance?: string;
  poolTokenBalance?: string;
  /** Set when the token uses the OKPad name or links but is not the official token (lib/brandWarning.ts). */
  brandWarning?: BrandWarning;
};

export type SnapshotFeeRouter = {
  [K in keyof FeeRouterState]: FeeRouterState[K] extends bigint ? string : FeeRouterState[K];
};

export type LaunchSnapshot = {
  chainKey: "mainnet" | "testnet";
  deployed: boolean;
  launchFee: string;
  blockNumber: string | null;
  chainId: number | null;
  feeRouter: SnapshotFeeRouter | null;
  tokens: SnapshotToken[];
  quoteUsdPrices: Record<string, string>;
  /** Factories of earlier suites whose tokens may be missing from this snapshot. Absent when complete. */
  incompleteSuites?: string[];
  /** How many public tokens exist when `tokens` holds only some of them. Absent when the list is complete. */
  tokenCount?: number;
};

export type TokenSnapshot = {
  chainKey: "mainnet" | "testnet";
  deployed: boolean;
  feeRouter: SnapshotFeeRouter | null;
  token: SnapshotToken | null;
  /** True when the requested token impersonates OKPad; `token` is then null. */
  impersonation?: boolean;
};

function feeToJson(fee: FeeRouterState | null): SnapshotFeeRouter | null {
  if (!fee) return null;
  return {
    mainToken: fee.mainToken,
    mainTokenLocked: fee.mainTokenLocked,
    platformTreasury: fee.platformTreasury,
    pendingBuybackOKB: fee.pendingBuybackOKB.toString(),
    totalFeesCollected: fee.totalFeesCollected.toString(),
    totalCreatorFeesAccrued: fee.totalCreatorFeesAccrued.toString(),
    totalTreasuryFeesAccrued: fee.totalTreasuryFeesAccrued.toString(),
    totalOkbSpentOnBuybacks: fee.totalOkbSpentOnBuybacks.toString(),
    totalMainTokenBurned: fee.totalMainTokenBurned.toString(),
    treasuryFees: fee.treasuryFees.toString(),
    mainTokenSupply: fee.mainTokenSupply.toString(),
  };
}

export function feeFromJson(fee: SnapshotFeeRouter | null): FeeRouterState | null {
  if (!fee) return null;
  // The browser learns here which token is the official one, so it never hides that token as a fake.
  noteOfficialToken(fee.mainToken);
  return {
    mainToken: fee.mainToken,
    mainTokenLocked: fee.mainTokenLocked,
    platformTreasury: fee.platformTreasury,
    pendingBuybackOKB: BigInt(fee.pendingBuybackOKB),
    totalFeesCollected: BigInt(fee.totalFeesCollected),
    totalCreatorFeesAccrued: BigInt(fee.totalCreatorFeesAccrued),
    totalTreasuryFeesAccrued: BigInt(fee.totalTreasuryFeesAccrued),
    totalOkbSpentOnBuybacks: BigInt(fee.totalOkbSpentOnBuybacks),
    totalMainTokenBurned: BigInt(fee.totalMainTokenBurned),
    treasuryFees: BigInt(fee.treasuryFees),
    mainTokenSupply: BigInt(fee.mainTokenSupply),
  };
}

export function tokenToJson(token: TokenRow): SnapshotToken {
  return {
    ...token,
    name: cleanDisplayText(token.name, 40) || "Unnamed token",
    symbol: cleanDisplayText(token.symbol, 20) || "TOKEN",
    createdAt: token.createdAt.toString(),
    positionId: token.positionId.toString(),
    lpNftTokenId: (token.lpNftTokenId ?? token.positionId).toString(),
    startingMcOkb: token.startingMcOkb.toString(),
    startingMc: token.startingMc.toString(),
    totalSupply: token.totalSupply.toString(),
    price: token.price.toString(),
    marketCap: token.marketCap.toString(),
    volumeOkb: token.volumeOkb.toString(),
    liquidity: (token.liquidity ?? 0n).toString(),
    poolQuoteBalance: token.poolQuoteBalance !== undefined ? token.poolQuoteBalance.toString() : undefined,
    poolTokenBalance: token.poolTokenBalance !== undefined ? token.poolTokenBalance.toString() : undefined,
    quoteUsd: plainUsd(token.quoteUsd),
    priceUsd: plainUsd(token.priceUsd),
    marketCapUsd: plainUsd(token.marketCapUsd),
    volume24hUsd: plainUsd(token.volume24hUsd),
    priceChange24hPct: token.priceChange24hPct === null || token.priceChange24hPct === undefined || !Number.isFinite(token.priceChange24hPct) ? null : token.priceChange24hPct.toFixed(4),
    txns24h: {
      buys: Math.max(0, Math.trunc(token.txns24h?.buys ?? 0)),
      sells: Math.max(0, Math.trunc(token.txns24h?.sells ?? 0)),
    },
  };
}

function plainUsd(value?: number): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value === 0) return "0";
  return value.toFixed(18).replace(/0+$/u, "").replace(/\.$/u, "");
}

export function quoteUsdPricesFromJson(prices?: Record<string, string> | null): Record<string, number> {
  const next: Record<string, number> = {};
  if (!prices) return next;
  for (const [id, value] of Object.entries(prices)) {
    const usd = Number(value);
    if (Number.isFinite(usd) && usd > 0) next[id] = usd;
  }
  return next;
}

export function quoteUsdPricesToJson(prices: Record<string, number>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [id, value] of Object.entries(prices)) {
    if (Number.isFinite(value) && value > 0) next[id] = plainUsd(value);
  }
  return next;
}

export function tokenFromJson(token: SnapshotToken): TokenRow {
  return {
    ...token,
    address: token.address as Address,
    // Snapshots predating the factory field only listed V1.5 launches. Preserve that
    // identity after a switch instead of routing the old row through the new suite.
    factory: token.factory ?? V1_5_SUITE.factory,
    creator: token.creator as Address,
    feeRecipient: token.feeRecipient as Address,
    pool: token.pool as Address,
    quote: token.quote as Address,
    createdAt: BigInt(token.createdAt),
    positionId: BigInt(token.positionId),
    lpNftTokenId: BigInt(token.lpNftTokenId || token.positionId),
    startingMcOkb: BigInt(token.startingMcOkb),
    startingMc: BigInt(token.startingMc),
    totalSupply: BigInt(token.totalSupply),
    price: BigInt(token.price),
    marketCap: BigInt(token.marketCap),
    volumeOkb: BigInt(token.volumeOkb),
    liquidity: BigInt(token.liquidity || "0"),
    poolQuoteBalance:
      token.poolQuoteBalance === undefined || token.poolQuoteBalance === null || token.poolQuoteBalance === ""
        ? undefined
        : BigInt(token.poolQuoteBalance),
    poolTokenBalance: token.poolTokenBalance ? BigInt(token.poolTokenBalance) : undefined,
    tokenDecimals: Number(token.tokenDecimals ?? 18),
    quoteUsd: Number(token.quoteUsd ?? 0),
    priceUsd: Number(token.priceUsd ?? 0),
    marketCapUsd: Number(token.marketCapUsd ?? 0),
    volume24hUsd: Number(token.volume24hUsd ?? 0),
    priceChange24hPct: token.priceChange24hPct === null || token.priceChange24hPct === undefined || token.priceChange24hPct === "" ? null : Number(token.priceChange24hPct),
    txns24h: {
      buys: Math.max(0, Math.trunc(token.txns24h?.buys ?? 0)),
      sells: Math.max(0, Math.trunc(token.txns24h?.sells ?? 0)),
    },
  };
}

export function snapshotToJson(input: {
  chainKey: "mainnet" | "testnet";
  deployed: boolean;
  launchFee: bigint;
  blockNumber: bigint | null;
  chainId: number | null;
  feeRouter: FeeRouterState | null;
  tokens: TokenRow[];
  quoteUsdPrices?: Record<string, number>;
  incompleteSuites?: readonly string[];
}): LaunchSnapshot {
  return {
    chainKey: input.chainKey,
    deployed: input.deployed,
    launchFee: input.launchFee.toString(),
    blockNumber: input.blockNumber === null ? null : input.blockNumber.toString(),
    chainId: input.chainId,
    feeRouter: feeToJson(input.feeRouter),
    tokens: input.tokens.map(tokenToJson),
    quoteUsdPrices: quoteUsdPricesToJson(input.quoteUsdPrices ?? {}),
    ...(input.incompleteSuites?.length ? { incompleteSuites: [...input.incompleteSuites] } : {}),
  };
}
