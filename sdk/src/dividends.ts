import {
  encodeFunctionData,
  getAddress,
  isAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { XLAYER_MAINNET_ADDRESSES, ZERO_ADDRESS } from "./addresses.js";
import { createOkpadPublicClient } from "./client.js";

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

export interface DividendReadOptions {
  /** Optional viem PublicClient; defaults to an X Layer Mainnet (196) client. */
  client?: PublicClient;
  /** Optional RPC URL used when client is not supplied. */
  rpcUrl?: string;
  /** Optional HolderDividendFactory override; defaults to XLAYER_MAINNET_ADDRESSES.HolderDividendFactory. */
  factoryAddress?: Address;
}

export interface DividendPoolStateOptions {
  /** Optional viem PublicClient; defaults to an X Layer Mainnet (196) client. */
  client?: PublicClient;
  /** Optional RPC URL used when client is not supplied. */
  rpcUrl?: string;
  /** Reward asset used for top-level pendingDividends & totalDistributed (defaults to native OKB sentinel ZERO_ADDRESS). */
  asset?: Address;
}

export interface DividendPoolLookup {
  readonly token: Address;
  readonly factory: Address;
  /** Deployed pool address when deployed, otherwise the deterministic CREATE2 predicted address. */
  readonly pool: Address;
  /** Deployed pool address, or null if not yet deployed. */
  readonly deployedPool: Address | null;
  /** Deterministic CREATE2 address predicted by HolderDividendFactory.predictPool(token). */
  readonly predictedPool: Address;
  readonly deployed: boolean;
}

export interface DividendAssetSnapshot {
  readonly asset: Address;
  readonly accRewardPerShare: bigint;
  readonly undistributed: bigint;
  readonly totalReceived: bigint;
  readonly totalClaimed: bigint;
  readonly totalDistributed: bigint;
  readonly accountedBalance: bigint;
  readonly pendingForAccount: bigint;
}

export interface DividendPoolState {
  readonly pool: Address;
  readonly deployed: boolean;
  readonly launchToken: Address | null;
  readonly feeRouter: Address | null;
  readonly account: Address | null;
  readonly totalStaked: bigint;
  readonly userStake: bigint;
  readonly userLastStakeBlock: bigint;
  readonly pendingDividends: bigint;
  readonly totalDistributed: bigint;
  readonly totalReceived: bigint;
  readonly totalClaimed: bigint;
  readonly undistributed: bigint;
  readonly rewardAssets: readonly Address[];
  readonly assets: readonly DividendAssetSnapshot[];
}

function normalizeAddress(addr: string, label: string): Address {
  if (!isAddress(addr, { strict: false })) {
    throw new TypeError(`${label} must be a valid 0x-prefixed EVM address`);
  }
  return getAddress(addr);
}

function resolveClient(options?: { client?: PublicClient; rpcUrl?: string }): PublicClient {
  return options?.client ?? createOkpadPublicClient(options?.rpcUrl);
}

/**
 * Look up the HolderDividendPool for a launch token on X Layer Mainnet (196).
 * Reads both `poolOf(token)` and `predictPool(token)` on HolderDividendFactory.
 */
export async function getDividendPoolForToken(
  token: Address,
  options?: DividendReadOptions,
): Promise<DividendPoolLookup> {
  const normalizedToken = normalizeAddress(token, "token");
  const factory = options?.factoryAddress
    ? normalizeAddress(options.factoryAddress, "factoryAddress")
    : XLAYER_MAINNET_ADDRESSES.HolderDividendFactory;
  const client = resolveClient(options);

  const [deployedAddr, predictedAddr] = await Promise.all([
    client.readContract({
      address: factory,
      abi: holderDividendFactoryAbi,
      functionName: "poolOf",
      args: [normalizedToken],
    }),
    client.readContract({
      address: factory,
      abi: holderDividendFactoryAbi,
      functionName: "predictPool",
      args: [normalizedToken],
    }),
  ]);

  const deployed = deployedAddr !== ZERO_ADDRESS;
  return {
    token: normalizedToken,
    factory,
    pool: deployed ? deployedAddr : predictedAddr,
    deployedPool: deployed ? deployedAddr : null,
    predictedPool: predictedAddr,
    deployed,
  };
}

/**
 * Read live state from a HolderDividendPool clone on X Layer Mainnet (196).
 * If the pool address has no deployed bytecode yet, returns a zeroed state with `deployed: false`.
 */
export async function getDividendPoolState(
  pool: Address,
  account?: Address,
  options?: DividendPoolStateOptions,
): Promise<DividendPoolState> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const normalizedAccount =
    account && account !== ZERO_ADDRESS ? normalizeAddress(account, "account") : null;
  const primaryAsset = options?.asset
    ? normalizeAddress(options.asset, "asset")
    : DIVIDEND_NATIVE_ASSET;
  const client = resolveClient(options);

  const code = await client.getCode({ address: normalizedPool });
  if (!code || code === "0x") {
    return {
      pool: normalizedPool,
      deployed: false,
      launchToken: null,
      feeRouter: null,
      account: normalizedAccount,
      totalStaked: 0n,
      userStake: 0n,
      userLastStakeBlock: 0n,
      pendingDividends: 0n,
      totalDistributed: 0n,
      totalReceived: 0n,
      totalClaimed: 0n,
      undistributed: 0n,
      rewardAssets: [],
      assets: [],
    };
  }

  const [launchToken, feeRouter, totalStaked, rawRewardAssets] = await Promise.all([
    client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "launchToken",
    }),
    client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "feeRouter",
    }),
    client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "totalStaked",
    }),
    client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "rewardAssets",
    }),
  ]);

  const assetList: Address[] = [...rawRewardAssets];
  if (!assetList.some((a) => a.toLowerCase() === primaryAsset.toLowerCase())) {
    assetList.unshift(primaryAsset);
  }

  const [accountReads, assetSnapshots] = await Promise.all([
    normalizedAccount
      ? Promise.all([
          client.readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "stakedBalance",
            args: [normalizedAccount],
          }),
          client.readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "lastStakeBlock",
            args: [normalizedAccount],
          }),
        ])
      : Promise.resolve([0n, 0n] as const),
    Promise.all(
      assetList.map(async (asset): Promise<DividendAssetSnapshot> => {
        const [stateTuple, pendingForAccount] = await Promise.all([
          client.readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "assetState",
            args: [asset],
          }),
          normalizedAccount
            ? client.readContract({
                address: normalizedPool,
                abi: holderDividendPoolAbi,
                functionName: "previewPendingRewards",
                args: [normalizedAccount, asset],
              })
            : Promise.resolve(0n),
        ]);
        const [accRewardPerShare, undistributed, totalReceived, totalClaimed, accountedBalance] =
          stateTuple;
        const totalDistributed = totalReceived >= undistributed ? totalReceived - undistributed : 0n;
        return {
          asset,
          accRewardPerShare,
          undistributed,
          totalReceived,
          totalClaimed,
          totalDistributed,
          accountedBalance,
          pendingForAccount,
        };
      }),
    ),
  ]);

  const [userStake, userLastStakeBlock] = accountReads;
  const primarySnapshot =
    assetSnapshots.find((s) => s.asset.toLowerCase() === primaryAsset.toLowerCase()) ??
    assetSnapshots[0];

  return {
    pool: normalizedPool,
    deployed: true,
    launchToken,
    feeRouter,
    account: normalizedAccount,
    totalStaked,
    userStake,
    userLastStakeBlock,
    pendingDividends: primarySnapshot?.pendingForAccount ?? 0n,
    totalDistributed: primarySnapshot?.totalDistributed ?? 0n,
    totalReceived: primarySnapshot?.totalReceived ?? 0n,
    totalClaimed: primarySnapshot?.totalClaimed ?? 0n,
    undistributed: primarySnapshot?.undistributed ?? 0n,
    rewardAssets: rawRewardAssets,
    assets: assetSnapshots,
  };
}

/**
 * Resolve the binary Holder Dividends launch toggle.
 * There is no partial split: either 100% of the 70% creator share goes to stakers via
 * the deterministic HolderDividendPool, or 100% goes to the creator's chosen wallet.
 *
 * V1.3: a dividend launch passes the HolderDividendFactory address as `feeRecipient`.
 * DirectLaunchFactory detects `feeRecipient == dividendFactory()` (once the dividend
 * factory is locked) and attaches the token's HolderDividendPool atomically via
 * `ensurePool(token)`, so the stored `feeRecipientOf(token)` is still the pool.
 */
export function resolveDividendFeeRecipient(params: {
  holderDividendsEnabled: boolean;
  creatorFeeRecipient: Address;
  /** Kept for API compatibility; no longer used as the launch feeRecipient on V1.3. */
  predictedDividendPool: Address;
  /**
   * HolderDividendFactory to pass as the launch feeRecipient. Defaults to
   * XLAYER_MAINNET_ADDRESSES.HolderDividendFactory.
   */
  dividendFactory?: Address;
}): DividendModeResolution {
  if (params.holderDividendsEnabled) {
    const dividendFactory = params.dividendFactory ?? XLAYER_MAINNET_ADDRESSES.HolderDividendFactory;
    if (!/^0x[0-9a-fA-F]{40}$/.test(dividendFactory) || dividendFactory.toLowerCase() === ZERO_ADDRESS) {
      throw new Error("dividendFactory must be a non-zero 20-byte address");
    }
    return {
      holderDividendsEnabled: true,
      feeRecipient: dividendFactory,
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

/** Encode HolderDividendPool.stake(amount) calldata with positive-amount guard. */
export function encodeStakeCalldata(amount: bigint): Hex {
  if (amount <= 0n) {
    throw new RangeError("amount must be greater than 0");
  }
  return encodeStakeDividendTokens(amount);
}

/** Encode HolderDividendPool.unstake(amount) calldata with positive-amount guard. */
export function encodeUnstakeCalldata(amount: bigint): Hex {
  if (amount <= 0n) {
    throw new RangeError("amount must be greater than 0");
  }
  return encodeUnstakeDividendTokens(amount);
}

/**
 * Encode HolderDividendPool claim calldata.
 * When `asset` is omitted or ZERO_ADDRESS, encodes `claim()` (native OKB).
 * When an ERC-20 `asset` address is provided, encodes `claimToken(asset)`.
 */
export function encodeClaimDividendsCalldata(asset?: Address): Hex {
  if (!asset || asset === ZERO_ADDRESS) {
    return encodeClaimDividends();
  }
  const normalizedAsset = normalizeAddress(asset, "asset");
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "claimToken",
    args: [normalizedAsset],
  });
}

/**
 * Encode HolderDividendPool reward sync calldata.
 * When `asset` is omitted or ZERO_ADDRESS, encodes `syncRewards()` (native OKB).
 * When an ERC-20 `asset` address is provided, encodes `syncRewardsToken(asset)`.
 */
export function encodeSyncRewardsCalldata(asset?: Address): Hex {
  if (!asset || asset === ZERO_ADDRESS) {
    return encodeSyncDividendRewards();
  }
  const normalizedAsset = normalizeAddress(asset, "asset");
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "syncRewardsToken",
    args: [normalizedAsset],
  });
}
