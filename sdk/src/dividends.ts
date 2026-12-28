import { encodeFunctionData, type Address, type Hex } from "viem";
import { ZERO_ADDRESS } from "./addresses.js";

/** Native OKB sentinel asset address inside HolderDividendPool. */
export const DIVIDEND_NATIVE_ASSET: Address = ZERO_ADDRESS;

/** Precision scaling factor used by HolderDividendPool.accRewardPerShare (1e27). */
export const DIVIDEND_ACC_PRECISION = 10n ** 27n;

/** Maximum tracked reward assets per HolderDividendPool (anti-DoS bound). */
export const DIVIDEND_MAX_REWARD_ASSETS = 8;

export const holderDividendFactoryAbi = [
  {
    type: "function",
    name: "poolImplementation",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "feeRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "launchFactory",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "poolOf",
    stateMutability: "view",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "poolCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "poolAt",
    stateMutability: "view",
    inputs: [{ name: "index", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "predictPool",
    stateMutability: "view",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "deployPool",
    stateMutability: "nonpayable",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ name: "pool", type: "address" }],
  },
  {
    type: "function",
    name: "ensurePool",
    stateMutability: "nonpayable",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ name: "pool", type: "address" }],
  },
  {
    type: "event",
    name: "PoolDeployed",
    inputs: [
      { name: "launchToken", type: "address", indexed: true },
      { name: "pool", type: "address", indexed: true },
    ],
  },
] as const;

export const holderDividendPoolAbi = [
  {
    type: "function",
    name: "launchToken",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "feeRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "totalStaked",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "stakedBalance",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "lastStakeBlock",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "rewardAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    type: "function",
    name: "assetState",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [
      { name: "accRewardPerShare", type: "uint256" },
      { name: "undistributed", type: "uint256" },
      { name: "totalReceived", type: "uint256" },
      { name: "totalClaimed", type: "uint256" },
      { name: "accountedBalance", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "pendingRewards",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "pendingRewardsToken",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
      { name: "asset", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "previewPendingRewards",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
      { name: "asset", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "stake",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "unstake",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "syncRewards",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [{ name: "distributed", type: "uint256" }],
  },
  {
    type: "function",
    name: "syncRewardsToken",
    stateMutability: "nonpayable",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [{ name: "distributed", type: "uint256" }],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [{ name: "amount", type: "uint256" }],
  },
  {
    type: "function",
    name: "claimToken",
    stateMutability: "nonpayable",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [{ name: "amount", type: "uint256" }],
  },
  {
    type: "function",
    name: "claimAll",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [{ name: "assetsClaimed", type: "uint256" }],
  },
] as const;

export interface DividendModeResolution {
  /** Binary mode: true routes 100% of the 70% creator share to HolderDividendPool; false routes 100% to creator. */
  holderDividendsEnabled: boolean;
  /** Exact feeRecipient address to pass to DirectLaunchFactory.launch() / launchQuoted(). */
  feeRecipient: Address;
  /** Share of total trading/tax fees going to stakers (7000 bps = 70%) or 0 when disabled. */
  holderFeeBps: 7000 | 0;
  /** Share of total trading/tax fees going to creator wallet (0 or 7000 bps). */
  creatorWalletFeeBps: 0 | 7000;
}

/**
 * Resolve the binary Holder Dividends launch toggle.
 * There is no partial split: either 100% of the 70% creator share goes to stakers via
 * the deterministic HolderDividendPool, or 100% goes to the creator's chosen wallet.
 */
export function resolveDividendFeeRecipient(params: {
  holderDividendsEnabled: boolean;
  creatorFeeRecipient: Address;
  predictedDividendPool: Address;
}): DividendModeResolution {
  if (params.holderDividendsEnabled) {
    return {
      holderDividendsEnabled: true,
      feeRecipient: params.predictedDividendPool,
      holderFeeBps: 7000,
      creatorWalletFeeBps: 0,
    };
  }
  return {
    holderDividendsEnabled: false,
    feeRecipient: params.creatorFeeRecipient,
    holderFeeBps: 0,
    creatorWalletFeeBps: 7000,
  };
}

/** Pure off-chain pro-rata dividend estimator matching HolderDividendPool's 1e27 precision math. */
export function computeProRataDividend(params: {
  rewardAmount: bigint;
  userStake: bigint;
  totalStaked: bigint;
}): bigint {
  if (params.rewardAmount <= 0n || params.userStake <= 0n || params.totalStaked <= 0n) {
    return 0n;
  }
  const perShare = (params.rewardAmount * DIVIDEND_ACC_PRECISION) / params.totalStaked;
  return (params.userStake * perShare) / DIVIDEND_ACC_PRECISION;
}

export function encodeDeployDividendPool(launchToken: Address): Hex {
  return encodeFunctionData({
    abi: holderDividendFactoryAbi,
    functionName: "deployPool",
    args: [launchToken],
  });
}

export function encodeStakeDividendTokens(amount: bigint): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "stake",
    args: [amount],
  });
}

export function encodeUnstakeDividendTokens(amount: bigint): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "unstake",
    args: [amount],
  });
}

export function encodeClaimDividends(): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "claim",
  });
}

export function encodeClaimAllDividends(): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "claimAll",
  });
}

export function encodeSyncDividendRewards(): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "syncRewards",
  });
}
