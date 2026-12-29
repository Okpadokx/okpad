import {
  createPublicClient,
  defineChain,
  encodeFunctionData,
  http,
  type Hex,
  type PublicClient,
} from "viem";
import {
  XLAYER_MAINNET_ADDRESSES,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_MAINNET_EXPLORER_URL,
  XLAYER_MAINNET_RPC_URL,
  ZERO_ADDRESS,
  type Address,
} from "./addresses.js";
import { directLaunchFactoryAbi, feeRouterAbi, lpLockerAbi, taxRouterAbi } from "./abis.js";
import { encodeSyncDividendRewards } from "./dividends.js";
import { LAUNCH_FEE_WEI, validateLaunchParams } from "./math.js";

export const xlayerMainnet = defineChain({
  id: XLAYER_MAINNET_CHAIN_ID,
  name: "X Layer Mainnet",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [XLAYER_MAINNET_RPC_URL] } },
  blockExplorers: {
    default: { name: "OKX Explorer", url: XLAYER_MAINNET_EXPLORER_URL },
  },
});

export function createOkpadPublicClient(rpcUrl: string = XLAYER_MAINNET_RPC_URL): PublicClient {
  return createPublicClient({
    chain: xlayerMainnet,
    transport: http(rpcUrl),
  });
}

export interface CallPayload {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
}

export interface LaunchQuotedCallArgs {
  name: string;
  symbol: string;
  metadataURI: string;
  feeRecipient?: Address;
  preset: 0 | 1 | 2;
  salt: Hex;
  minTokensOut?: bigint;
  quote?: Address;
  extraTaxBps?: number;
  quoteBuyAmount?: bigint;
  initialOkbBuyWei?: bigint;
  launchFeeWei?: bigint;
}

export function encodeLaunchQuotedCall(args: LaunchQuotedCallArgs): CallPayload {
  const quote = args.quote ?? XLAYER_MAINNET_ADDRESSES.WOKB;
  const extraTaxBps = args.extraTaxBps ?? 0;
  const check = validateLaunchParams({
    name: args.name,
    symbol: args.symbol,
    metadataURI: args.metadataURI,
    preset: args.preset,
    quote,
    extraTaxBps,
  });
  if (!check.ok) {
    throw new Error(`Invalid launch params: ${check.errors.join("; ")}`);
  }

  const isWokb = quote.toLowerCase() === XLAYER_MAINNET_ADDRESSES.WOKB.toLowerCase();
  const launchFee = args.launchFeeWei ?? LAUNCH_FEE_WEI;
  const initialOkbBuy = args.initialOkbBuyWei ?? 0n;
  if (!isWokb && initialOkbBuy > 0n) {
    throw new Error("initialOkbBuyWei must be 0 when launching against a non-OKB quote; use quoteBuyAmount instead");
  }

  const data = encodeFunctionData({
    abi: directLaunchFactoryAbi,
    functionName: "launchQuoted",
    args: [
      args.name,
      args.symbol,
      args.metadataURI,
      args.feeRecipient ?? ZERO_ADDRESS,
      args.preset,
      args.salt,
      args.minTokensOut ?? 0n,
      quote,
      extraTaxBps,
      args.quoteBuyAmount ?? 0n,
    ],
  });

  return {
    to: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
    data,
    value: launchFee + (isWokb ? initialOkbBuy : 0n),
  };
}

/**
 * Encode LpLocker.collectFeesForToken(token) for standard (non-dividend) tokens.
 * For dividend tokens, only the HolderDividendPool may collect LP fees — use
 * `encodeCollectTokenFeesCall(token, dividendPool)` or `pool.syncRewards()` instead.
 */
export function encodeCollectFeesCall(token: Address): CallPayload {
  return {
    to: XLAYER_MAINNET_ADDRESSES.LpLocker,
    data: encodeFunctionData({
      abi: lpLockerAbi,
      functionName: "collectFeesForToken",
      args: [token],
    }),
    value: 0n,
  };
}

/**
 * Encode LP fee collection for any launch token.
 * When `dividendPool` is provided (non-zero), routes to `dividendPool.syncRewards()`
 * because only the pool may collect LP fees on dividend tokens. Otherwise calls
 * `LpLocker.collectFeesForToken(token)`.
 */
export function encodeCollectTokenFeesCall(token: Address, dividendPool?: Address | null): CallPayload {
  if (dividendPool && dividendPool.toLowerCase() !== ZERO_ADDRESS.toLowerCase()) {
    return {
      to: dividendPool,
      data: encodeSyncDividendRewards(),
      value: 0n,
    };
  }
  return encodeCollectFeesCall(token);
}

function requirePositive(value: bigint, label: string): void {
  if (typeof value !== "bigint" || value <= 0n) {
    throw new Error(`${label} must be a positive bigint`);
  }
}

/**
 * V1.3 executor-only buyback: spends `amountIn` of the pending OKB buyback balance
 * (amountIn must be > 0 and <= pendingBuybackOKB) and burns the main token.
 * Only FeeRouter.buybackExecutor() may call this.
 */
export function encodeBuybackAndBurnCall(amountIn: bigint, minTokensOut: bigint): CallPayload {
  requirePositive(amountIn, "amountIn");
  requirePositive(minTokensOut, "minTokensOut");
  return {
    to: XLAYER_MAINNET_ADDRESSES.FeeRouter,
    data: encodeFunctionData({
      abi: feeRouterAbi,
      functionName: "executeBuybackAndBurn",
      args: [amountIn, minTokensOut],
    }),
    value: 0n,
  };
}

/**
 * Validates a Uniswap V3 encoded path for a quote -> WOKB buyback leg, mirroring
 * FeeRouter._validateQuoteToWokbPath: 1 to 3 hops (43, 66 or 89 bytes), first token
 * is `quote`, last token is WOKB, no zero token, no self-hop, no zero fee.
 * Pool existence is checked on-chain.
 */
export function validateQuoteToWokbPath(quote: Address, path: Hex): void {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(path)) throw new Error("path must be 0x-prefixed bytes");
  const bytes = (path.length - 2) / 2;
  if (bytes < 43 || bytes > 89 || (bytes - 20) % 23 !== 0) {
    throw new Error("InvalidRoute: path must encode 1 to 3 hops (43, 66 or 89 bytes)");
  }
  const hex = path.slice(2).toLowerCase();
  const tokenAt = (offset: number) => "0x" + hex.slice(offset * 2, offset * 2 + 40);
  const feeAt = (offset: number) => parseInt(hex.slice(offset * 2, offset * 2 + 6), 16);
  if (tokenAt(0) !== quote.toLowerCase()) throw new Error("InvalidRoute: path must start with the quote token");
  if (tokenAt(bytes - 20) !== XLAYER_MAINNET_ADDRESSES.WOKB.toLowerCase()) {
    throw new Error("InvalidRoute: path must end with WOKB");
  }
  for (let offset = 0; offset + 43 <= bytes; offset += 23) {
    const a = tokenAt(offset);
    const b = tokenAt(offset + 23);
    if (a === ZERO_ADDRESS || b === ZERO_ADDRESS || a === b || feeAt(offset + 20) === 0) {
      throw new Error("InvalidRoute: path hop has a zero token, identical tokens, or a zero fee");
    }
  }
}

/** Encodes a Uniswap V3 path: tokens[0], fee[0], tokens[1], ..., tokens[n]. */
export function encodeV3Path(tokens: readonly Address[], fees: readonly number[]): Hex {
  if (tokens.length < 2 || fees.length !== tokens.length - 1) {
    throw new Error("encodeV3Path needs n+1 tokens and n fees");
  }
  let out = "0x";
  tokens.forEach((token, i) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) throw new Error(`Invalid path token: ${token}`);
    out += token.slice(2).toLowerCase();
    if (i < fees.length) {
      const fee = fees[i] as number;
      if (!Number.isInteger(fee) || fee <= 0 || fee > 0xffffff) throw new Error(`Invalid path fee: ${fee}`);
      out += fee.toString(16).padStart(6, "0");
    }
  });
  return out as Hex;
}

/**
 * V1.3 executor-only quote buyback: converts `amountIn` of pendingBuybackQuote[quote]
 * to WOKB along an explicit V3 path (quote ... WOKB), then buys and burns the main token.
 * Both minimums must be nonzero. Only FeeRouter.buybackExecutor() may call this.
 */
export function encodeBuybackAndBurnQuoteCall(
  quote: Address,
  amountIn: bigint,
  path: Hex,
  minWokbOut: bigint,
  minTokensOut: bigint,
): CallPayload {
  if (quote.toLowerCase() === ZERO_ADDRESS || quote.toLowerCase() === XLAYER_MAINNET_ADDRESSES.WOKB.toLowerCase()) {
    throw new Error("QuoteMismatch: quote must be a non-OKB ERC-20 quote");
  }
  requirePositive(amountIn, "amountIn");
  requirePositive(minWokbOut, "minWokbOut");
  requirePositive(minTokensOut, "minTokensOut");
  validateQuoteToWokbPath(quote, path);
  return {
    to: XLAYER_MAINNET_ADDRESSES.FeeRouter,
    data: encodeFunctionData({
      abi: feeRouterAbi,
      functionName: "executeBuybackAndBurnQuote",
      args: [quote, amountIn, path, minWokbOut, minTokensOut],
    }),
    value: 0n,
  };
}

/**
 * V1.3 LpLocker.swapPendingTokenFees: swaps `amountIn` of a token's pending (unsold)
 * token fees with an explicit nonzero minimum. Callable by the owner, the token's
 * fee recipient, or the token's creator.
 */
export function encodeSwapPendingTokenFeesCall(token: Address, amountIn: bigint, minQuoteOut: bigint): CallPayload {
  requirePositive(amountIn, "amountIn");
  requirePositive(minQuoteOut, "minQuoteOut");
  return {
    to: XLAYER_MAINNET_ADDRESSES.LpLocker,
    data: encodeFunctionData({
      abi: lpLockerAbi,
      functionName: "swapPendingTokenFees",
      args: [token, amountIn, minQuoteOut],
    }),
    value: 0n,
  };
}

/** Reads DirectLaunchFactory.creatorNonce(creator), the nonce used in the creator's next deploy salt. */
export async function getCreatorNonce(
  creator: Address,
  client: PublicClient = createOkpadPublicClient(),
): Promise<bigint> {
  return client.readContract({
    address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
    abi: directLaunchFactoryAbi,
    functionName: "creatorNonce",
    args: [creator],
  });
}

/** Reads DirectLaunchFactory.creatorOf(token). */
export async function getTokenCreator(token: Address, client: PublicClient = createOkpadPublicClient()): Promise<Address> {
  return client.readContract({
    address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
    abi: directLaunchFactoryAbi,
    functionName: "creatorOf",
    args: [token],
  });
}

export interface DividendFactoryStatus {
  readonly dividendFactory: Address;
  readonly locked: boolean;
}

/** Reads DirectLaunchFactory.dividendFactory() and dividendFactoryLocked(). */
export async function getDividendFactoryStatus(
  client: PublicClient = createOkpadPublicClient(),
): Promise<DividendFactoryStatus> {
  const [dividendFactory, locked] = await Promise.all([
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      abi: directLaunchFactoryAbi,
      functionName: "dividendFactory",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      abi: directLaunchFactoryAbi,
      functionName: "dividendFactoryLocked",
    }),
  ]);
  return { dividendFactory, locked };
}

export function encodeClaimCreatorFeesCall(): CallPayload {
  return {
    to: XLAYER_MAINNET_ADDRESSES.FeeRouter,
    data: encodeFunctionData({
      abi: feeRouterAbi,
      functionName: "claimCreatorFees",
    }),
    value: 0n,
  };
}

export function encodeClaimCreatorQuoteFeesCall(quote: Address): CallPayload {
  return {
    to: XLAYER_MAINNET_ADDRESSES.FeeRouter,
    data: encodeFunctionData({
      abi: feeRouterAbi,
      functionName: "claimCreatorFeesQuote",
      args: [quote],
    }),
    value: 0n,
  };
}

export function encodeBuyWithOkbCall(token: Address, okbInWei: bigint, minTokensOut: bigint = 0n): CallPayload {
  return {
    to: XLAYER_MAINNET_ADDRESSES.TaxRouter,
    data: encodeFunctionData({
      abi: taxRouterAbi,
      functionName: "buyWithOkb",
      args: [token, minTokensOut],
    }),
    value: okbInWei,
  };
}

export function encodeSellForQuoteCall(token: Address, tokenInWei: bigint, minQuoteOut: bigint = 0n): CallPayload {
  return {
    to: XLAYER_MAINNET_ADDRESSES.TaxRouter,
    data: encodeFunctionData({
      abi: taxRouterAbi,
      functionName: "sellForQuote",
      args: [token, tokenInWei, minQuoteOut],
    }),
    value: 0n,
  };
}

export interface ProtocolSnapshot {
  readonly tokenCount: bigint;
  readonly allowedQuoteCount: bigint;
  readonly launchFeeOKB: bigint;
  readonly totalFeesCollected: bigint;
  readonly pendingBuybackOKB: bigint;
  readonly treasuryFees: bigint;
  readonly mainToken: Address;
  readonly mainTokenLocked: boolean;
}

export async function getProtocolSnapshot(client: PublicClient = createOkpadPublicClient()): Promise<ProtocolSnapshot> {
  const [
    tokenCount,
    allowedQuoteCount,
    launchFeeOKB,
    totalFeesCollected,
    pendingBuybackOKB,
    treasuryFees,
    mainToken,
    mainTokenLocked,
  ] = await Promise.all([
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      abi: directLaunchFactoryAbi,
      functionName: "tokenCount",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      abi: directLaunchFactoryAbi,
      functionName: "allowedQuoteCount",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      abi: directLaunchFactoryAbi,
      functionName: "launchFeeOKB",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      abi: feeRouterAbi,
      functionName: "totalFeesCollected",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      abi: feeRouterAbi,
      functionName: "pendingBuybackOKB",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      abi: feeRouterAbi,
      functionName: "treasuryFees",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      abi: feeRouterAbi,
      functionName: "mainToken",
    }),
    client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      abi: feeRouterAbi,
      functionName: "mainTokenLocked",
    }),
  ]);

  return {
    tokenCount,
    allowedQuoteCount,
    launchFeeOKB,
    totalFeesCollected,
    pendingBuybackOKB,
    treasuryFees,
    mainToken,
    mainTokenLocked,
  };
}

