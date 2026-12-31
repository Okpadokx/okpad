import {
  encodeFunctionData,
  getAddress,
  isAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { XLAYER_MAINNET_ADDRESSES, ZERO_ADDRESS } from "./addresses.js";
import { suiteForToken } from "./suites.js";
import { feeRouterAbi } from "./abis.js";
import { createOkpadPublicClient } from "./client.js";

/** Native OKB sentinel reward asset inside HolderDividendPool. */
export const DIVIDEND_NATIVE_ASSET: Address = ZERO_ADDRESS;

/** Precision scaling factor used by the automatic HolderDividendPool accumulator (1e36). */
export const DIVIDEND_ACC_PRECISION = 10n ** 36n;

/** STREAM_DURATION() on the round-based pool: short on-chain minimum round length (anti-gaming guard), in seconds (5 minutes). */
export const DIVIDEND_STREAM_DURATION = 300n;

/** MIN_ROUND_DURATION() on HolderDividendPool: minimum payout round length in seconds (5 minutes). */
export const DIVIDEND_MIN_ROUND_LENGTH = 300n;

/** Gas cap used by batchClaimFor for each native OKB push (smart-wallet / multisig safe with cold SSTORE). */
export const DIVIDEND_PUSH_GAS_LIMIT = 100_000n;

/** Gas cap used by batchClaimFor for each ERC-20 reward push. */
export const DIVIDEND_PUSH_ERC20_GAS_LIMIT = 150_000n;

/** Minimum gasleft() required on entry to syncRewards() before attempting atomic LpLocker collection (1.5M). */
export const DIVIDEND_MIN_COLLECT_GAS = 1_500_000n;

/** Recommended minimum gas limit for syncRewards() transactions: max(estimate * 1.3, 2_000_000). */
export const DIVIDEND_SYNC_REWARDS_MIN_GAS = 2_000_000n;

/** Divisor applied to preset-0 starting MC to derive per-pool minRoundReward(). */
export const DIVIDEND_MIN_ROUND_REWARD_DIVISOR = 4_000n;

/** Duration (90 days in seconds) before an undeliverable failed payout may be reclaimed to the pot. */
export const DIVIDEND_EXPIRY_DURATION = 7_776_000n;

/** Compute a safe gas limit for HolderDividendPool.syncRewards(): max(ceil(estimate * 1.3), 2_000_000). */
export function computeSyncRewardsGas(estimate?: bigint | null): bigint {
  if (!estimate || estimate <= 0n) return DIVIDEND_SYNC_REWARDS_MIN_GAS;
  const buffered = (estimate * 13_000n + 9_999n) / 10_000n;
  return buffered > DIVIDEND_SYNC_REWARDS_MIN_GAS ? buffered : DIVIDEND_SYNC_REWARDS_MIN_GAS;
}

/** Burn address 0x...0001 permanently excluded from HolderDividendPool. */
export const DIVIDEND_BURN_ADDRESS_ONE: Address = "0x0000000000000000000000000000000000000001";

export const holderDividendFactoryAbi = [
  {
    type: "function",
    name: "owner",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "poolImplementation",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "feeRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "launchFactory",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "lpLocker",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "swapRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "positionManager",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "v3Factory",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "wokb",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "taxRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "poolOf",
    stateMutability: "view",
    inputs: [
      { name: "launchToken", type: "address" },
    ],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "poolCount",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "poolAt",
    stateMutability: "view",
    inputs: [
      { name: "index", type: "uint256" },
    ],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "predictPool",
    stateMutability: "view",
    inputs: [
      { name: "launchToken", type: "address" },
    ],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "setTaxRouter",
    stateMutability: "nonpayable",
    inputs: [
      { name: "taxRouter_", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "deployPoolForLaunch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "launchToken", type: "address" },
      { name: "v3Pool", type: "address" },
      { name: "quote", type: "address" },
    ],
    outputs: [
      { name: "pool", type: "address" },
    ],
  },
  {
    type: "event",
    name: "PoolDeployed",
    inputs: [
      { name: "launchToken", type: "address", indexed: true },
      { name: "pool", type: "address", indexed: true },
      { name: "v3Pool", type: "address", indexed: true },
      { name: "rewardAsset", type: "address", indexed: false },
    ],
  },
  {
    type: "event",
    name: "TaxRouterSet",
    inputs: [{ name: "taxRouter", type: "address", indexed: true }],
  },
] as const;

/** Automatic (no-staking) HolderDividendPool, matching IHolderDividendPool in the V1.5 design. */
export const holderDividendPoolAbi = [
  {
    type: "function",
    name: "NATIVE_ASSET",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "DEAD_ADDRESS",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "ACC_PRECISION",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "STREAM_DURATION",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "PUSH_GAS_LIMIT",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "launchToken",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "rewardAsset",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "v3Pool",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "feeRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "launchFactory",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "dividendFactory",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "address" },
    ],
  },
  {
    type: "function",
    name: "totalEligibleSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "eligibleBalance",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
    ],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "isExcluded",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
    ],
    outputs: [
      { name: "", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "pendingRewards",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
    ],
    outputs: [
      { name: "", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "batchPendingRewards",
    stateMutability: "view",
    inputs: [
      { name: "users", type: "address[]" },
    ],
    outputs: [
      { name: "amounts", type: "uint256[]" },
    ],
  },
  // Additive constants & round views from HolderDividendPool.sol (CHANGES.md).
  {
    type: "function",
    name: "BURN_ADDRESS_ONE",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "MIN_ROUND_DURATION",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "PUSH_ERC20_GAS_LIMIT",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "MIN_COLLECT_GAS",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "MIN_ROUND_REWARD_DIVISOR",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "minRoundReward",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "EXPIRY_DURATION",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "roundCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "roundInfo",
    stateMutability: "view",
    inputs: [{ name: "roundId", type: "uint256" }],
    outputs: [
      { name: "rewardPerWeight", type: "uint256" },
      { name: "accAtEnd", type: "uint256" },
      { name: "startTime", type: "uint64" },
      { name: "endTime", type: "uint64" },
      { name: "totalWeight", type: "uint256" },
      { name: "distributed", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "currentRoundInfo",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint256" },
      { name: "roundStart", type: "uint64" },
      { name: "earliestClose", type: "uint64" },
      { name: "liveTotalWeight", type: "uint256" },
      { name: "waitingRewards", type: "uint256" },
      { name: "lastRoundAmount", type: "uint256" },
      { name: "lastClosedAt", type: "uint64" },
    ],
  },
  {
    type: "function",
    name: "roundWeight",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      { name: "userWeight", type: "uint256" },
      { name: "totalWeight", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "failedPayoutOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      { name: "amount", type: "uint256" },
      { name: "failedAt", type: "uint64" },
    ],
  },
  {
    type: "function",
    name: "reclaimExpired",
    stateMutability: "nonpayable",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "reclaimed", type: "uint256" }],
  },
  {
    type: "function",
    name: "batchReclaimExpired",
    stateMutability: "nonpayable",
    inputs: [{ name: "users", type: "address[]" }],
    outputs: [
      { name: "reclaimedCount", type: "uint256" },
      { name: "totalReclaimed", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "ExpiredPayoutReclaimed",
    anonymous: false,
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  { type: "error", name: "ExclusionManagementDisabled", inputs: [] },
  { type: "error", name: "PayoutNotExpired", inputs: [] },
  { type: "error", name: "NativeNotAccepted", inputs: [] },
  { type: "error", name: "InsufficientGasForCollection", inputs: [] },
  { type: "error", name: "CollectionFailed", inputs: [] },
  {
    type: "function",
    name: "streamInfo",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "asset", type: "address" },
      { name: "accRewardPerShare", type: "uint256" },
      { name: "streamTotal", type: "uint256" },
      { name: "streamDistributed", type: "uint256" },
      { name: "streamStart", type: "uint64" },
      { name: "periodFinish", type: "uint64" },
      { name: "undistributed", type: "uint256" },
      { name: "totalReceived", type: "uint256" },
      { name: "totalClaimed", type: "uint256" },
      { name: "eligibleSupply", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "syncRewards",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [
      { name: "newlyArrived", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [
      { name: "amount", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "claimFor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "user", type: "address" },
    ],
    outputs: [
      { name: "amount", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "batchClaimFor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "users", type: "address[]" },
    ],
    outputs: [
      { name: "paidCount", type: "uint256" },
      { name: "totalPaid", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "excludeV3Pool",
    stateMutability: "nonpayable",
    inputs: [
      { name: "poolAddr", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setExcludedContract",
    stateMutability: "nonpayable",
    inputs: [
      { name: "account", type: "address" },
      { name: "excluded", type: "bool" },
    ],
    outputs: [],
  },
  {
    type: "event",
    name: "RewardsClaimed",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "caller", type: "address", indexed: true },
    ],
  },
  {
    type: "event",
    name: "PayoutFailed",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RewardsSynced",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "newlyArrived", type: "uint256", indexed: false },
      { name: "streamedNow", type: "uint256", indexed: false },
      { name: "undistributed", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RewardStreamUpdated",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "streamTotal", type: "uint256", indexed: false },
      { name: "rewardRate", type: "uint256", indexed: false },
      { name: "streamStart", type: "uint64", indexed: false },
      { name: "periodFinish", type: "uint64", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ExclusionUpdated",
    inputs: [
      { name: "account", type: "address", indexed: true },
      { name: "excluded", type: "bool", indexed: false },
    ],
  },
  // V1.6: 24-hour gradual release of parked token-fee proceeds (absent on V1.5 pools).
  { type: "function", name: "PARKED_STREAM_DURATION", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "pendingParkedNotification", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "streamedReserve", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "lastStreamUpdate", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "streamEnd", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  {
    type: "event",
    name: "ParkedReleaseQueued",
    inputs: [
      { name: "amount", type: "uint256", indexed: false },
      { name: "streamedReserve", type: "uint256", indexed: false },
      { name: "streamEnd", type: "uint64", indexed: false },
    ],
  },
] as const;

export interface DividendModeResolution {
  /** Binary mode: true routes 100% of the 70% creator share to HolderDividendPool; false routes 100% to creator. */
  holderDividendsEnabled: boolean;
  /** Exact feeRecipient address to pass to DirectLaunchFactory.launch() / launchQuoted(). */
  feeRecipient: Address;
  /** Share of total trading/tax fees going to holders (7000 bps = 70%) or 0 when disabled. */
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

export interface DividendStreamInfo {
  readonly pool: Address;
  readonly deployed: boolean;
  /** Reward asset: ZERO_ADDRESS for native OKB, otherwise the token's ERC-20 quote. */
  readonly asset: Address;
  readonly accRewardPerShare: bigint;
  readonly streamTotal: bigint;
  readonly streamDistributed: bigint;
  readonly streamStart: bigint;
  readonly periodFinish: bigint;
  readonly undistributed: bigint;
  readonly totalReceived: bigint;
  readonly totalClaimed: bigint;
  readonly eligibleSupply: bigint;
  /** Last closed round amount (streamTotal, equal to streamDistributed). */
  readonly lastRoundAmount: bigint;
  /** Start of the current open round (streamStart). */
  readonly roundStart: bigint;
  /** Earliest time the current round may close (periodFinish). */
  readonly earliestClose: bigint;
  /** Seconds until earliestClose, 0 when it has passed. */
  readonly secondsUntilEarliestClose: bigint;
}

/** Historical snapshot for a completed round (1-indexed), from HolderDividendPool.roundInfo(roundId). */
export interface DividendRoundSnapshot {
  readonly roundId: bigint;
  readonly rewardPerWeight: bigint;
  readonly accAtEnd: bigint;
  readonly startTime: bigint;
  readonly endTime: bigint;
  readonly totalWeight: bigint;
  readonly distributed: bigint;
}

/** Active-round and last-round summary from HolderDividendPool.currentRoundInfo(). */
export interface DividendCurrentRoundInfo {
  readonly roundId: bigint;
  readonly roundStart: bigint;
  readonly earliestClose: bigint;
  readonly liveTotalWeight: bigint;
  readonly waitingRewards: bigint;
  readonly lastRoundAmount: bigint;
  readonly lastClosedAt: bigint;
}

/** Live active-round time-weight for a holder and the pool total, from HolderDividendPool.roundWeight(user). */
export interface DividendRoundWeight {
  readonly userWeight: bigint;
  readonly totalWeight: bigint;
}

/** Isolated failed push payout waiting to be claimed or expired after 90 days, from failedPayoutOf(user). */
export interface DividendFailedPayout {
  readonly amount: bigint;
  readonly failedAt: bigint;
}

export interface DividendPoolState {
  readonly pool: Address;
  readonly deployed: boolean;
  readonly launchToken: Address | null;
  readonly feeRouter: Address | null;
  /** Single reward asset of the pool (ZERO_ADDRESS = native OKB). */
  readonly rewardAsset: Address | null;
  readonly account: Address | null;
  /** Tokens held by eligible holders (excludes LP pool, lockers, routers, burn address). */
  readonly totalEligibleSupply: bigint;
  /** The account's dividend-eligible balance. Holders earn automatically on what they hold. */
  readonly eligibleBalance: bigint;
  /** True when the account is excluded from dividends (LP pool, routers, contracts excluded by the factory owner). */
  readonly accountExcluded: boolean;
  readonly pendingDividends: bigint;
  readonly stream: DividendStreamInfo | null;
  /** Closed payout rounds (roundCount), or null if the pool does not expose it. */
  readonly roundsPaid: bigint | null;
  /** Active-round summary from currentRoundInfo(), or null if the pool does not expose it. */
  readonly currentRound: DividendCurrentRoundInfo | null;
  /** Holder's live active-round weight from roundWeight(account), or null if no account or unavailable. */
  readonly roundWeight: DividendRoundWeight | null;
  /** Holder's isolated failed push payout from failedPayoutOf(account), or null if no account or unavailable. */
  readonly failedPayout: DividendFailedPayout | null;
  /** Minimum undistributed reward required to close a round (minRoundReward()). */
  readonly minRoundReward: bigint;
  /** Fees already sitting in FeeRouter for this pool waiting to be pulled by syncRewards(). */
  readonly uncollectedFeeRouter: bigint;
  readonly totalReceived: bigint;
  readonly totalClaimed: bigint;
  readonly undistributed: bigint;
  /** Amount paid in the last closed round (streamInfo.streamDistributed). */
  readonly totalDistributed: bigint;
  /**
   * V1.6: parked token-fee proceeds released into this pool and streaming linearly into undistributed
   * over 24 hours. Null when the pool predates V1.6 (no streamedReserve()).
   */
  readonly parkedStream: ParkedReleaseStream | null;
}

function normalizeAddress(addr: string, label: string): Address {
  if (!isAddress(addr, { strict: false })) {
    throw new TypeError(label + " must be a valid 0x-prefixed EVM address");
  }
  return getAddress(addr);
}

function resolveClient(options?: { client?: PublicClient; rpcUrl?: string }): PublicClient {
  return options?.client ?? createOkpadPublicClient(options?.rpcUrl);
}

/**
 * Look up the HolderDividendPool for a launch token on X Layer Mainnet (196).
 * Reads both poolOf(token) and predictPool(token) on HolderDividendFactory.
 */
export async function getDividendPoolForToken(
  token: Address,
  options?: DividendReadOptions,
): Promise<DividendPoolLookup> {
  const normalizedToken = normalizeAddress(token, "token");
  const client = resolveClient(options);
  // Without an override, use the dividend factory of the suite that launched the token, so pools of
  // tokens launched on an earlier suite are still found after the current suite changes.
  const factory = options?.factoryAddress
    ? normalizeAddress(options.factoryAddress, "factoryAddress")
    : (await suiteForToken(normalizedToken, client)).dividendFactory;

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

function streamFromTuple(
  pool: Address,
  t: readonly [Address, bigint, bigint, bigint, number | bigint, number | bigint, bigint, bigint, bigint, bigint],
  nowSec: bigint,
): DividendStreamInfo {
  const [asset, accRewardPerShare, streamTotal, streamDistributed, streamStart, periodFinish, undistributed, totalReceived, totalClaimed, eligibleSupply] = t;
  const finish = BigInt(periodFinish);
  const secondsUntilEarliestClose = finish > nowSec ? finish - nowSec : 0n;
  return {
    pool,
    deployed: true,
    asset,
    accRewardPerShare,
    streamTotal,
    streamDistributed,
    streamStart: BigInt(streamStart),
    periodFinish: finish,
    undistributed,
    totalReceived,
    totalClaimed,
    eligibleSupply,
    lastRoundAmount: streamTotal,
    roundStart: BigInt(streamStart),
    earliestClose: finish,
    secondsUntilEarliestClose,
  };
}

const EMPTY_STREAM_TUPLE = [ZERO_ADDRESS, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n] as const;

/** Read the round state of an automatic HolderDividendPool (streamInfo, mapped to rounds). */
export async function getDividendStreamInfo(
  pool: Address,
  options?: DividendPoolStateOptions & { nowSec?: bigint },
): Promise<DividendStreamInfo> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const client = resolveClient(options);
  const code = await client.getCode({ address: normalizedPool });
  if (!code || code === "0x") {
    return { ...streamFromTuple(normalizedPool, EMPTY_STREAM_TUPLE, 0n), deployed: false };
  }
  const t = await client.readContract({
    address: normalizedPool,
    abi: holderDividendPoolAbi,
    functionName: "streamInfo",
  });
  const nowSec = options?.nowSec ?? BigInt(Math.floor(Date.now() / 1000));
  return streamFromTuple(normalizedPool, t, nowSec);
}

/** Read one holder's pending automatic dividends (already accrued, paid by the keeper or claimable). */
export async function getPendingDividends(
  pool: Address,
  account: Address,
  options?: DividendPoolStateOptions,
): Promise<bigint> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const normalizedAccount = normalizeAddress(account, "account");
  const client = resolveClient(options);
  const code = await client.getCode({ address: normalizedPool });
  if (!code || code === "0x") return 0n;
  return client.readContract({
    address: normalizedPool,
    abi: holderDividendPoolAbi,
    functionName: "pendingRewards",
    args: [normalizedAccount],
  });
}

/** Read pending dividends for many holders in one call (keeper helper). */
export async function getBatchPendingDividends(
  pool: Address,
  accounts: readonly Address[],
  options?: DividendPoolStateOptions,
): Promise<bigint[]> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const users = accounts.map((a, i) => normalizeAddress(a, "accounts[" + i + "]"));
  if (users.length === 0) return [];
  const client = resolveClient(options);
  const amounts = await client.readContract({
    address: normalizedPool,
    abi: holderDividendPoolAbi,
    functionName: "batchPendingRewards",
    args: [users],
  });
  return [...amounts];
}

/**
 * Read live state from an automatic HolderDividendPool clone on X Layer Mainnet (196).
 * If the pool address has no deployed bytecode yet, returns a zeroed state with deployed: false.
 */
export async function getDividendPoolState(
  pool: Address,
  account?: Address,
  options?: DividendPoolStateOptions & { nowSec?: bigint },
): Promise<DividendPoolState> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const normalizedAccount =
    account && account !== ZERO_ADDRESS ? normalizeAddress(account, "account") : null;
  const client = resolveClient(options);

  const code = await client.getCode({ address: normalizedPool });
  if (!code || code === "0x") {
    return {
      pool: normalizedPool,
      deployed: false,
      launchToken: null,
      feeRouter: null,
      rewardAsset: null,
      account: normalizedAccount,
      totalEligibleSupply: 0n,
      eligibleBalance: 0n,
      accountExcluded: false,
      pendingDividends: 0n,
      stream: null,
      roundsPaid: null,
      currentRound: null,
      roundWeight: null,
      failedPayout: null,
      minRoundReward: 0n,
      uncollectedFeeRouter: 0n,
      totalReceived: 0n,
      totalClaimed: 0n,
      undistributed: 0n,
      totalDistributed: 0n,
      parkedStream: null,
    };
  }

  const [launchToken, feeRouter, rewardAsset, totalEligibleSupply, streamTuple, accountReads, pendingDividends] =
    await Promise.all([
      client.readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "launchToken" }),
      client.readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "feeRouter" }),
      client.readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "rewardAsset" }),
      client.readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "totalEligibleSupply" }),
      client.readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "streamInfo" }),
      normalizedAccount
        ? Promise.all([
            client.readContract({
              address: normalizedPool,
              abi: holderDividendPoolAbi,
              functionName: "eligibleBalance",
              args: [normalizedAccount],
            }),
            client.readContract({
              address: normalizedPool,
              abi: holderDividendPoolAbi,
              functionName: "isExcluded",
              args: [normalizedAccount],
            }),
          ])
        : Promise.resolve([0n, false] as const),
      normalizedAccount
        ? client.readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "pendingRewards",
            args: [normalizedAccount],
          })
        : Promise.resolve(0n),
    ]);

  const [roundsPaid, currentRoundTuple, roundWeightTuple, failedPayoutTuple, uncollectedFeeRouter, minRoundReward] = await Promise.all([
    client
      .readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "roundCount" })
      .catch(() => null),
    client
      .readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "currentRoundInfo" })
      .catch(() => null),
    normalizedAccount
      ? client
          .readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "roundWeight",
            args: [normalizedAccount],
          })
          .catch(() => null)
      : Promise.resolve(null),
    normalizedAccount
      ? client
          .readContract({
            address: normalizedPool,
            abi: holderDividendPoolAbi,
            functionName: "failedPayoutOf",
            args: [normalizedAccount],
          })
          .catch(() => null)
      : Promise.resolve(null),
    (rewardAsset.toLowerCase() === ZERO_ADDRESS.toLowerCase()
      ? client.readContract({
          address: feeRouter,
          abi: feeRouterAbi,
          functionName: "creatorFees",
          args: [normalizedPool],
        })
      : client.readContract({
          address: feeRouter,
          abi: feeRouterAbi,
          functionName: "creatorFeesQuote",
          args: [normalizedPool, rewardAsset],
        })
    ).catch(() => 0n),
    client
      .readContract({ address: normalizedPool, abi: holderDividendPoolAbi, functionName: "minRoundReward" })
      .catch(() => 0n),
  ]);
  const parkedStreamReads = await readParkedStreamRaw(client, normalizedPool);

  const nowSec = options?.nowSec ?? BigInt(Math.floor(Date.now() / 1000));
  const stream = streamFromTuple(normalizedPool, streamTuple, nowSec);
  const [eligibleBalance, accountExcluded] = accountReads;

  const currentRound: DividendCurrentRoundInfo | null = currentRoundTuple
    ? {
        roundId: currentRoundTuple[0],
        roundStart: BigInt(currentRoundTuple[1]),
        earliestClose: BigInt(currentRoundTuple[2]),
        liveTotalWeight: currentRoundTuple[3],
        waitingRewards: currentRoundTuple[4],
        lastRoundAmount: currentRoundTuple[5],
        lastClosedAt: BigInt(currentRoundTuple[6]),
      }
    : null;

  const roundWeight: DividendRoundWeight | null = roundWeightTuple
    ? { userWeight: roundWeightTuple[0], totalWeight: roundWeightTuple[1] }
    : null;

  const failedPayout: DividendFailedPayout | null = failedPayoutTuple
    ? { amount: failedPayoutTuple[0], failedAt: BigInt(failedPayoutTuple[1]) }
    : null;

  return {
    pool: normalizedPool,
    deployed: true,
    launchToken,
    feeRouter,
    rewardAsset,
    account: normalizedAccount,
    totalEligibleSupply,
    eligibleBalance,
    accountExcluded,
    pendingDividends,
    stream,
    roundsPaid,
    currentRound,
    roundWeight,
    failedPayout,
    minRoundReward,
    uncollectedFeeRouter,
    totalReceived: stream.totalReceived,
    totalClaimed: stream.totalClaimed,
    undistributed: stream.undistributed,
    totalDistributed: stream.streamDistributed,
    parkedStream: parkedStreamReads ? computeParkedReleaseStream(parkedStreamReads, nowSec) : null,
  };
}

/**
 * Resolve the binary Holder Dividends launch toggle.
 * There is no partial split: either 100% of the 70% creator share goes to holders automatically via
 * the deterministic HolderDividendPool, or 100% goes to the creator's chosen wallet.
 *
 * A dividend launch passes the HolderDividendFactory address as feeRecipient.
 * DirectLaunchFactory detects feeRecipient == dividendFactory() (once the dividend
 * factory is locked) and deploys and attaches the token's HolderDividendPool atomically,
 * so the stored feeRecipientOf(token) is the pool.
 */
export function resolveDividendFeeRecipient(params: {
  holderDividendsEnabled: boolean;
  creatorFeeRecipient: Address;
  /** Kept for API compatibility; not used as the launch feeRecipient. */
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

/** Pure off-chain pro-rata dividend estimator using the pool's 1e36 precision math. */
export function computeProRataDividend(params: {
  rewardAmount: bigint;
  /** Holder's eligible balance. */
  holderBalance: bigint;
  totalEligibleSupply: bigint;
}): bigint {
  if (params.rewardAmount <= 0n || params.holderBalance <= 0n || params.totalEligibleSupply <= 0n) {
    return 0n;
  }
  const perShare = (params.rewardAmount * DIVIDEND_ACC_PRECISION) / params.totalEligibleSupply;
  return (params.holderBalance * perShare) / DIVIDEND_ACC_PRECISION;
}

/** Encode HolderDividendPool.claim() — fallback pull for the connected holder. */
export function encodeClaimDividends(): Hex {
  return encodeFunctionData({ abi: holderDividendPoolAbi, functionName: "claim" });
}

/** Alias of encodeClaimDividends(): the fallback "Claim now" call. */
export function claimDividends(): Hex {
  return encodeClaimDividends();
}

/**
 * Encode HolderDividendPool claim calldata.
 * The automatic pool pays a single reward asset, so this always encodes claim().
 * The optional asset argument is accepted for API compatibility and validated when given.
 */
export function encodeClaimDividendsCalldata(asset?: Address): Hex {
  if (asset) normalizeAddress(asset, "asset");
  return encodeClaimDividends();
}

/** Encode HolderDividendPool.claimFor(user): permissionless push of one holder's dividends to that holder. */
export function encodeClaimForDividends(user: Address): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "claimFor",
    args: [normalizeAddress(user, "user")],
  });
}

/** Encode HolderDividendPool.batchClaimFor(users): permissionless keeper push to many holders. */
export function encodeBatchClaimForDividends(users: readonly Address[]): Hex {
  if (users.length === 0) throw new RangeError("users must not be empty");
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "batchClaimFor",
    args: [users.map((u, i) => normalizeAddress(u, "users[" + i + "]"))],
  });
}

/** Alias of encodeBatchClaimForDividends(users). */
export function batchClaimDividends(users: readonly Address[]): Hex {
  return encodeBatchClaimForDividends(users);
}

/** Encode HolderDividendPool.syncRewards() calldata. */
export function encodeSyncDividendRewards(): Hex {
  return encodeFunctionData({ abi: holderDividendPoolAbi, functionName: "syncRewards" });
}

/** Encode HolderDividendPool.syncRewards() calldata. The optional asset is validated and ignored (single reward asset). */
export function encodeSyncRewardsCalldata(asset?: Address): Hex {
  if (asset) normalizeAddress(asset, "asset");
  return encodeSyncDividendRewards();
}

/**
 * Read the number of closed payout rounds (roundCount).
 * Returns null when the pool is not deployed or does not expose roundCount().
 */
export async function getDividendRoundCount(
  pool: Address,
  options?: DividendPoolStateOptions,
): Promise<bigint | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const client = resolveClient(options);
  try {
    return await client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "roundCount",
    });
  } catch {
    return null;
  }
}

/**
 * Read a completed round's historical snapshot (1-indexed) from HolderDividendPool.roundInfo(roundId).
 * Returns null when the pool does not expose roundInfo().
 */
export async function getDividendRoundInfo(
  pool: Address,
  roundId: bigint,
  options?: DividendPoolStateOptions,
): Promise<DividendRoundSnapshot | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  if (roundId < 1n) throw new RangeError("roundId must be >= 1");
  const client = resolveClient(options);
  try {
    const [rewardPerWeight, accAtEnd, startTime, endTime, totalWeight, distributed] =
      await client.readContract({
        address: normalizedPool,
        abi: holderDividendPoolAbi,
        functionName: "roundInfo",
        args: [roundId],
      });
    return {
      roundId,
      rewardPerWeight,
      accAtEnd,
      startTime: BigInt(startTime),
      endTime: BigInt(endTime),
      totalWeight,
      distributed,
    };
  } catch {
    return null;
  }
}

/**
 * Read the active-round and last-round summary from HolderDividendPool.currentRoundInfo().
 * Returns null when the pool does not expose currentRoundInfo().
 */
export async function getDividendCurrentRoundInfo(
  pool: Address,
  options?: DividendPoolStateOptions,
): Promise<DividendCurrentRoundInfo | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const client = resolveClient(options);
  try {
    const [roundId, roundStart, earliestClose, liveTotalWeight, waitingRewards, lastRoundAmount, lastClosedAt] =
      await client.readContract({
        address: normalizedPool,
        abi: holderDividendPoolAbi,
        functionName: "currentRoundInfo",
      });
    return {
      roundId,
      roundStart: BigInt(roundStart),
      earliestClose: BigInt(earliestClose),
      liveTotalWeight,
      waitingRewards,
      lastRoundAmount,
      lastClosedAt: BigInt(lastClosedAt),
    };
  } catch {
    return null;
  }
}

/**
 * Read a holder's live time-weight (balance x seconds held) in the active round and the active round's
 * live total weight from HolderDividendPool.roundWeight(user).
 * Returns null when the pool does not expose roundWeight().
 */
export async function getDividendRoundWeight(
  pool: Address,
  account: Address,
  options?: DividendPoolStateOptions,
): Promise<DividendRoundWeight | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const normalizedAccount = normalizeAddress(account, "account");
  const client = resolveClient(options);
  try {
    const [userWeight, totalWeight] = await client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "roundWeight",
      args: [normalizedAccount],
    });
    return { userWeight, totalWeight };
  } catch {
    return null;
  }
}

/**
 * Read isolated failed push payout amount and failure timestamp for a user from failedPayoutOf(user).
 * Returns null when the pool does not expose failedPayoutOf().
 */
export async function getDividendFailedPayout(
  pool: Address,
  account: Address,
  options?: DividendPoolStateOptions,
): Promise<DividendFailedPayout | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const normalizedAccount = normalizeAddress(account, "account");
  const client = resolveClient(options);
  try {
    const [amount, failedAt] = await client.readContract({
      address: normalizedPool,
      abi: holderDividendPoolAbi,
      functionName: "failedPayoutOf",
      args: [normalizedAccount],
    });
    return { amount, failedAt: BigInt(failedAt) };
  } catch {
    return null;
  }
}

/** Encode HolderDividendPool.reclaimExpired(user) calldata. */
export function encodeReclaimExpiredDividends(user: Address): Hex {
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "reclaimExpired",
    args: [normalizeAddress(user, "user")],
  });
}

/** Encode HolderDividendPool.batchReclaimExpired(users) calldata. */
export function encodeBatchReclaimExpiredDividends(users: readonly Address[]): Hex {
  if (!Array.isArray(users) || users.length === 0) {
    throw new RangeError("users must be a non-empty array");
  }
  return encodeFunctionData({
    abi: holderDividendPoolAbi,
    functionName: "batchReclaimExpired",
    args: [users.map((u, i) => normalizeAddress(u, "users[" + i + "]"))],
  });
}



// ── V1.6 parked-fee release stream ─────────────────────────────────────

/** PARKED_STREAM_DURATION on V1.6 HolderDividendPool clones: released parked token fees vest linearly over 24 hours. */
export const PARKED_STREAM_DURATION_SECONDS = 86_400n;

/** Raw V1.6 parked-release storage of a HolderDividendPool, as stored at the last syncRewards(). */
export interface ParkedReleaseStreamRaw {
  readonly streamedReserve: bigint;
  readonly lastStreamUpdate: bigint;
  readonly streamEnd: bigint;
  readonly pendingParkedNotification: bigint;
  readonly duration: bigint;
}

/**
 * V1.6 parked-fee release stream of a HolderDividendPool, evaluated at `asOf`.
 * Released parked token-fee proceeds are held in streamedReserve and drip linearly into undistributed
 * over 24 hours, so a late buyer cannot take a whole backlog in one round. The stored streamedReserve
 * only shrinks when syncRewards() runs, so remaining/vested are interpolated to `asOf` the same way
 * the contract does (floor division).
 */
export interface ParkedReleaseStream {
  /** streamedReserve() as stored at the last syncRewards(). */
  readonly storedReserve: bigint;
  readonly lastStreamUpdate: bigint;
  readonly streamEnd: bigint;
  /** pendingParkedNotification(): released proceeds tagged by LpLocker but not yet queued into the stream (queued by the next syncRewards()). */
  readonly pendingNotification: bigint;
  /** Reserve still waiting to vest at `asOf`. */
  readonly remaining: bigint;
  /** Part of storedReserve that has vested by `asOf` but is credited to undistributed only at the next syncRewards(). */
  readonly vestedNotSynced: bigint;
  /** Seconds until streamEnd at `asOf` (0 when finished or idle). */
  readonly secondsRemaining: bigint;
  /** Stream length in seconds (PARKED_STREAM_DURATION, 86400). */
  readonly duration: bigint;
  readonly asOf: bigint;
  /** True when anything is still streaming or waiting to be queued. */
  readonly active: boolean;
}

/** Interpolate the V1.6 parked-release stream to `nowSec` (pure). */
export function computeParkedReleaseStream(raw: ParkedReleaseStreamRaw, nowSec: bigint): ParkedReleaseStream {
  const reserve = raw.streamedReserve;
  const last = raw.lastStreamUpdate;
  const end = raw.streamEnd;
  let remaining = reserve;
  if (reserve > 0n) {
    if (nowSec <= last) remaining = reserve;
    else if (nowSec >= end) remaining = 0n;
    else {
      const drip = (reserve * (nowSec - last)) / (end - last);
      remaining = drip > 0n ? reserve - drip : reserve;
    }
  }
  const vestedNotSynced = reserve - remaining;
  const secondsRemaining = reserve > 0n && end > nowSec ? end - nowSec : 0n;
  return {
    storedReserve: reserve,
    lastStreamUpdate: last,
    streamEnd: end,
    pendingNotification: raw.pendingParkedNotification,
    remaining,
    vestedNotSynced,
    secondsRemaining,
    duration: raw.duration > 0n ? raw.duration : PARKED_STREAM_DURATION_SECONDS,
    asOf: nowSec,
    active: remaining > 0n || raw.pendingParkedNotification > 0n,
  };
}

async function readParkedStreamRaw(client: PublicClient, pool: Address): Promise<ParkedReleaseStreamRaw | null> {
  try {
    const [streamedReserve, lastStreamUpdate, streamEnd, pendingParkedNotification] = await Promise.all([
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamedReserve" }),
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "lastStreamUpdate" }),
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamEnd" }),
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "pendingParkedNotification" }),
    ]);
    const duration = await client
      .readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "PARKED_STREAM_DURATION" })
      .catch(() => PARKED_STREAM_DURATION_SECONDS);
    return {
      streamedReserve,
      lastStreamUpdate: BigInt(lastStreamUpdate),
      streamEnd: BigInt(streamEnd),
      pendingParkedNotification,
      duration,
    };
  } catch {
    return null;
  }
}

/**
 * Read the V1.6 parked-fee release stream of a HolderDividendPool.
 * Returns null for pools deployed before V1.6 (the getters revert or return no data).
 */
export async function getParkedReleaseStream(
  pool: Address,
  options?: DividendPoolStateOptions & { nowSec?: bigint },
): Promise<ParkedReleaseStream | null> {
  const normalizedPool = normalizeAddress(pool, "pool");
  const client = resolveClient(options);
  const raw = await readParkedStreamRaw(client, normalizedPool);
  if (!raw) return null;
  return computeParkedReleaseStream(raw, options?.nowSec ?? BigInt(Math.floor(Date.now() / 1000)));
}
