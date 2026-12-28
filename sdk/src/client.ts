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
