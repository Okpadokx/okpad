import { classifySyncResult, parseSyncReceiptOutcome } from "./dividendSync";
import { type Address, type PublicClient, type WalletClient } from "viem";
import {
  erc20Abi,
  feeRouterAbi,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  launchpadAbi,
  lpLockerAbi,
  nonfungiblePositionManagerAbi,
} from "./abi";
import {
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  LAUNCHPAD_ADDRESS,
  NONFUNGIBLE_POSITION_MANAGER_ADDRESS,
  ZERO_ADDRESS,
  holderDividendFactoryReady,
} from "./config";
import { viemChainFor, type ChainKey } from "./chains";
import { creatorShareOf } from "./earnings";
import { withGasBuffer } from "./gasBuffer";
import { preflightContract } from "./preflight";
import { waitForSuccessfulReceipt } from "./receipts";
import { getPublicClient } from "./rpc";
import type { TokenRow } from "./rpc";
import { findSuite } from "./suites";
import { guarded, isRevert } from "./txGuard";

export const DIVIDEND_NATIVE_ASSET = ZERO_ADDRESS;

/** Minimum gas to pass to HolderDividendPool.syncRewards() so MIN_COLLECT_GAS (1.5M) is always satisfied. */
export const SYNC_REWARDS_MIN_GAS = 2_000_000n;

/** Compute syncRewards gas limit: max(ceil(estimate * 1.3), 2_000_000). */
export function syncRewardsGasLimit(estimate?: bigint | null): bigint {
  if (!estimate || estimate <= 0n) return SYNC_REWARDS_MIN_GAS;
  const buffered = withGasBuffer(estimate);
  return buffered > SYNC_REWARDS_MIN_GAS ? buffered : SYNC_REWARDS_MIN_GAS;
}
const MAX_UINT128 = (1n << 128n) - 1n;

export type DividendRoundState = {
  /** Current active round id (1-indexed), or null if currentRoundInfo() is unavailable. */
  roundId: bigint | null;
  lastRoundAmount: bigint;
  lastRoundClosedAt: bigint | null;
  roundStart: bigint;
  earliestClose: bigint;
  /** Undistributed fees already sitting inside HolderDividendPool. */
  undistributed: bigint;
  /** Pool fees already routed to FeeRouter waiting to be pulled by syncRewards(). */
  uncollectedFeeRouter: bigint;
  /** Estimated 70% quote-side LP fees still uncollected in Uniswap V3 (best-effort). */
  uncollectedLpShare: bigint;
  /** Total waiting for the next payout. */
  waitingRewards: bigint;
  /** Some fees could not be read, so waitingRewards is a lower limit. */
  waitingIncomplete: boolean;
  /** Minimum undistributed reward required to close a round (minRoundReward()). */
  minRoundReward: bigint;
  totalReceived: bigint;
  totalClaimed: bigint;
};

export type DividendRoundWeight = {
  userWeight: bigint;
  totalWeight: bigint;
};

export type DividendFailedPayout = {
  amount: bigint;
  failedAt: bigint;
};

export type DividendPoolState = {
  enabled: boolean;
  pool: Address | null;
  deployed: boolean;
  /** Reward asset of the pool: ZERO_ADDRESS for native OKB, otherwise the ERC-20 quote. */
  rewardAsset: Address | null;
  /** Connected wallet's launch-token balance. */
  yourBalance: bigint;
  /** Balance that earns dividends (0 when the wallet is excluded, e.g. a pool or router). */
  eligibleBalance: bigint;
  excluded: boolean;
  /** Pending dividends in the pool's single reward asset. */
  pending: bigint;
  totalEligibleSupply: bigint;
  round: DividendRoundState | null;
  /** Number of closed payout rounds from roundCount(), or null when unavailable. */
  roundsPaid: bigint | null;
  /** Connected wallet's active-round weight and pool total weight from roundWeight(user). */
  roundWeight: DividendRoundWeight | null;
  /** Connected wallet's isolated failed push payout from failedPayoutOf(user). */
  failedPayout: DividendFailedPayout | null;
  /**
   * V1.6: parked token-fee proceeds released into this pool and streaming linearly into the rounds
   * over 24 hours. Null when the pool predates V1.6 (no streamedReserve()).
   */
  parkedStream: ParkedReleaseStream | null;
};

/** PARKED_STREAM_DURATION on V1.6 HolderDividendPool clones (24 hours). */
export const PARKED_STREAM_DURATION_SECONDS = 86_400n;

export type ParkedReleaseStream = {
  /** streamedReserve() as stored at the last syncRewards(). */
  storedReserve: bigint;
  lastStreamUpdate: bigint;
  streamEnd: bigint;
  /** pendingParkedNotification(): released proceeds tagged by LpLocker, queued into the stream by the next syncRewards(). */
  pendingNotification: bigint;
  /** Reserve still waiting to vest at asOf. */
  remaining: bigint;
  /** Part of storedReserve that has vested by asOf but is credited to the rounds only at the next syncRewards(). */
  vestedNotSynced: bigint;
  /** Seconds until streamEnd at asOf (0 when finished or idle). */
  secondsRemaining: bigint;
  duration: bigint;
  asOf: bigint;
  /** True when anything is still streaming or waiting to be queued. */
  active: boolean;
};

/**
 * Interpolate the V1.6 parked-release stream to nowSec (pure), mirroring HolderDividendPool._dripStreamedReserve.
 * The stored streamedReserve only shrinks when syncRewards() runs, so remaining/vested are computed for "now".
 */
export function computeParkedReleaseStream(
  raw: {
    streamedReserve: bigint;
    lastStreamUpdate: bigint;
    streamEnd: bigint;
    pendingParkedNotification: bigint;
    duration?: bigint;
  },
  nowSec: bigint,
): ParkedReleaseStream {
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
  const duration = raw.duration && raw.duration > 0n ? raw.duration : PARKED_STREAM_DURATION_SECONDS;
  return {
    storedReserve: reserve,
    lastStreamUpdate: last,
    streamEnd: end,
    pendingNotification: raw.pendingParkedNotification,
    remaining,
    vestedNotSynced: reserve - remaining,
    secondsRemaining: reserve > 0n && end > nowSec ? end - nowSec : 0n,
    duration,
    asOf: nowSec,
    active: remaining > 0n || raw.pendingParkedNotification > 0n,
  };
}

async function readParkedReleaseStream(client: PublicClient, pool: Address): Promise<ParkedReleaseStream | null> {
  try {
    const [streamedReserve, lastStreamUpdate, streamEnd, pendingParkedNotification] = await Promise.all([
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamedReserve" }) as Promise<bigint>,
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "lastStreamUpdate" }) as Promise<
        number | bigint
      >,
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamEnd" }) as Promise<
        number | bigint
      >,
      client.readContract({
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "pendingParkedNotification",
      }) as Promise<bigint>,
    ]);
    const duration = await (
      client.readContract({
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "PARKED_STREAM_DURATION",
      }) as Promise<bigint>
    ).catch(() => PARKED_STREAM_DURATION_SECONDS);
    return computeParkedReleaseStream(
      {
        streamedReserve,
        lastStreamUpdate: BigInt(lastStreamUpdate),
        streamEnd: BigInt(streamEnd),
        pendingParkedNotification,
        duration,
      },
      BigInt(Math.floor(Date.now() / 1000)),
    );
  } catch {
    // Pools deployed before V1.6 do not expose the parked-release getters.
    return null;
  }
}

export type SyncDividendResult = {
  txHash: `0x${string}` | null;
  roundClosed: boolean;
  tooEarly: boolean;
  earliestClose: bigint | null;
  message: string;
};

function sameAddress(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export async function predictLaunchDividendPool(
  chainKey: ChainKey,
  creator: Address,
  name: string,
  symbol: string,
  salt: `0x${string}`,
): Promise<{ token: Address; pool: Address } | null> {
  if (!holderDividendFactoryReady() || !name || !symbol) return null;
  const client = getPublicClient(chainKey);
  const token = (await client.readContract({
    address: LAUNCHPAD_ADDRESS as Address,
    abi: launchpadAbi,
    functionName: "predictToken",
    args: [creator, name, symbol, salt],
  })) as Address;
  const pool = (await client.readContract({
    address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
    abi: holderDividendFactoryAbi,
    functionName: "predictPool",
    args: [token],
  })) as Address;
  return { token, pool };
}

/** The factory saying no, or having no code. Anything else is a failed read, which must not turn into "pays nobody". */
function isNoAnswer(error: unknown): boolean {
  let at: unknown = error;
  for (let depth = 0; at && depth < 8; depth += 1) {
    if ((at as { name?: string }).name === "ContractFunctionZeroDataError") return true;
    at = (at as { cause?: unknown }).cause;
  }
  return isRevert(error);
}

/** Throws when X Layer could not be read. */
export async function resolveDividendPool(
  chainKey: ChainKey,
  token: Pick<TokenRow, "address" | "feeRecipient" | "factory">,
): Promise<{ enabled: boolean; pool: Address | null; deployed: boolean }> {
  const client = getPublicClient(chainKey);
  let predicted: Address | null = null;
  let mapped: Address | null = null;
  const dividendFactory = findSuite(token.factory)?.dividendFactory ?? "";
  if (/^0x[a-fA-F0-9]{40}$/.test(dividendFactory)) {
    try {
      mapped = (await client.readContract({
        address: dividendFactory as Address,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token.address],
      })) as Address;
    } catch (error) {
      if (!isNoAnswer(error)) throw error;
    }
    try {
      predicted = (await client.readContract({
        address: dividendFactory as Address,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token.address],
      })) as Address;
    } catch (error) {
      if (!isNoAnswer(error)) throw error;
    }
  }

  const feeRecipient = token.feeRecipient;
  const matchesFactory =
    (mapped && mapped !== ZERO_ADDRESS && sameAddress(feeRecipient, mapped)) ||
    (predicted && sameAddress(feeRecipient, predicted));
  // Only a pool made by our own factory counts. A creator can set any contract as fee recipient, and a
  // contract that merely claims this token as its own could show made-up rewards.
  if (!matchesFactory) return { enabled: false, pool: null, deployed: false };

  const pool = (mapped && mapped !== ZERO_ADDRESS ? mapped : predicted || feeRecipient) as Address;
  const code = await client.getBytecode({ address: pool });
  return { enabled: true, pool, deployed: Boolean(code && code !== "0x") };
}

/**
 * Best-effort estimate of the 70% holder share of uncollected quote-side Uniswap V3 LP fees.
 * Uses a read-only collect simulation as LpLocker so live accrued fees are included. Null when it could not be read.
 */
async function readUncollectedLpQuoteShare(
  client: PublicClient,
  lpLocker: Address | undefined,
  tokenAddress: Address,
  quoteAddress: Address,
): Promise<bigint | null> {
  if (!lpLocker || !NONFUNGIBLE_POSITION_MANAGER_ADDRESS) return null;
  try {
    const positionId = (await client.readContract({
      address: lpLocker,
      abi: lpLockerAbi,
      functionName: "positionOf",
      args: [tokenAddress],
    })) as bigint;
    if (!positionId || positionId === 0n) return 0n;

    const [pos, sim] = await Promise.all([
      client.readContract({
        address: NONFUNGIBLE_POSITION_MANAGER_ADDRESS as Address,
        abi: nonfungiblePositionManagerAbi,
        functionName: "positions",
        args: [positionId],
      }),
      client.simulateContract({
        account: lpLocker,
        address: NONFUNGIBLE_POSITION_MANAGER_ADDRESS as Address,
        abi: nonfungiblePositionManagerAbi,
        functionName: "collect",
        args: [
          {
            tokenId: positionId,
            recipient: lpLocker,
            amount0Max: MAX_UINT128,
            amount1Max: MAX_UINT128,
          },
        ],
      }),
    ]);

    const token0 = pos[2];
    const token1 = pos[3];
    const [amount0, amount1] = sim.result;
    let quoteFees = 0n;
    if (sameAddress(token0, quoteAddress)) {
      quoteFees = amount0;
    } else if (sameAddress(token1, quoteAddress)) {
      quoteFees = amount1;
    }
    return creatorShareOf(quoteFees);
  } catch {
    return null;
  }
}

export async function readDividendState(
  chainKey: ChainKey,
  token: Pick<TokenRow, "address" | "feeRecipient" | "factory" | "quote" | "quoteSymbol">,
  user?: Address | null,
): Promise<DividendPoolState> {
  const empty: DividendPoolState = {
    enabled: false,
    pool: null,
    deployed: false,
    rewardAsset: null,
    yourBalance: 0n,
    eligibleBalance: 0n,
    excluded: false,
    pending: 0n,
    totalEligibleSupply: 0n,
    round: null,
    roundsPaid: null,
    roundWeight: null,
    failedPayout: null,
    parkedStream: null,
  };
  const resolved = await resolveDividendPool(chainKey, token);
  if (!resolved.enabled || !resolved.pool) return empty;
  if (!resolved.deployed) return { ...empty, enabled: true, pool: resolved.pool, deployed: false };

  const client = getPublicClient(chainKey);
  const pool = resolved.pool;
  const suite = findSuite(token.factory);
  const [
    roundsPaid,
    currentRoundTuple,
    rewardAsset,
    totalEligibleSupply,
    streamTuple,
    yourBalance,
    eligibleBalance,
    excluded,
    pending,
    roundWeightTuple,
    failedPayoutTuple,
    uncollectedLpShare,
    minRoundReward,
  ] = await Promise.all([
    (client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "roundCount" }) as Promise<bigint>).catch(
      () => null,
    ),
    (
      client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "currentRoundInfo" }) as Promise<
        readonly [bigint, number | bigint, number | bigint, bigint, bigint, bigint, number | bigint]
      >
    ).catch(() => null),
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "rewardAsset" }) as Promise<Address>,
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "totalEligibleSupply" }) as Promise<bigint>,
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamInfo" }) as Promise<
      readonly [Address, bigint, bigint, bigint, number | bigint, number | bigint, bigint, bigint, bigint, bigint]
    >,
    user
      ? (client.readContract({
          address: token.address,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "eligibleBalance",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "isExcluded",
          args: [user],
        }) as Promise<boolean>)
      : Promise.resolve(false),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "pendingRewards",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    user
      ? (
          client.readContract({
            address: pool,
            abi: holderDividendPoolAbi,
            functionName: "roundWeight",
            args: [user],
          }) as Promise<readonly [bigint, bigint]>
        ).catch(() => null)
      : Promise.resolve(null),
    user
      ? (
          client.readContract({
            address: pool,
            abi: holderDividendPoolAbi,
            functionName: "failedPayoutOf",
            args: [user],
          }) as Promise<readonly [bigint, number | bigint]>
        ).catch(() => null)
      : Promise.resolve(null),
    readUncollectedLpQuoteShare(client, suite?.lpLocker, token.address, token.quote),
    (client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "minRoundReward" }) as Promise<bigint>).catch(
      () => 0n,
    ),
  ]);
  const parkedStream = await readParkedReleaseStream(client, pool);

  const [uncollectedFeeRouter, lastRoundSnapshot] = await Promise.all([
    suite?.feeRouter
      ? (sameAddress(rewardAsset, ZERO_ADDRESS)
          ? (client.readContract({
              address: suite.feeRouter,
              abi: feeRouterAbi,
              functionName: "creatorFees",
              args: [pool],
            }) as Promise<bigint>)
          : (client.readContract({
              address: suite.feeRouter,
              abi: feeRouterAbi,
              functionName: "creatorFeesQuote",
              args: [pool, rewardAsset],
            }) as Promise<bigint>)
        ).catch(() => null)
      : Promise.resolve(null),
    roundsPaid && roundsPaid > 0n
      ? (
          client.readContract({
            address: pool,
            abi: holderDividendPoolAbi,
            functionName: "roundInfo",
            args: [roundsPaid],
          }) as Promise<readonly [bigint, bigint, number | bigint, number | bigint, bigint, bigint]>
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const [, , streamLastRound, , streamStart, streamEarliestClose, streamUndistributed, totalReceived, totalClaimed] =
    streamTuple;

  const roundStart = currentRoundTuple ? BigInt(currentRoundTuple[1]) : BigInt(streamStart);
  const earliestClose = currentRoundTuple ? BigInt(currentRoundTuple[2]) : BigInt(streamEarliestClose);
  const undistributed = currentRoundTuple ? currentRoundTuple[4] : streamUndistributed;
  const lastRoundAmount = lastRoundSnapshot
    ? lastRoundSnapshot[5]
    : currentRoundTuple
      ? currentRoundTuple[5]
      : streamLastRound;
  const lastRoundClosedAt = lastRoundSnapshot
    ? BigInt(lastRoundSnapshot[3])
    : currentRoundTuple && BigInt(currentRoundTuple[6]) > 0n
      ? BigInt(currentRoundTuple[6])
      : null;

  return {
    enabled: true,
    pool,
    deployed: true,
    rewardAsset,
    yourBalance,
    eligibleBalance,
    excluded,
    pending,
    totalEligibleSupply,
    roundsPaid,
    roundWeight: roundWeightTuple ? { userWeight: roundWeightTuple[0], totalWeight: roundWeightTuple[1] } : null,
    failedPayout: failedPayoutTuple ? { amount: failedPayoutTuple[0], failedAt: BigInt(failedPayoutTuple[1]) } : null,
    parkedStream,
    round: {
      roundId: currentRoundTuple ? currentRoundTuple[0] : null,
      lastRoundAmount,
      lastRoundClosedAt,
      roundStart,
      earliestClose,
      undistributed,
      uncollectedFeeRouter: uncollectedFeeRouter ?? 0n,
      uncollectedLpShare: uncollectedLpShare ?? 0n,
      waitingIncomplete: uncollectedFeeRouter === null || uncollectedLpShare === null,
      // V1.6: include the part of the parked-release stream that has vested since the last syncRewards().
      waitingRewards:
        undistributed + (uncollectedFeeRouter ?? 0n) + (uncollectedLpShare ?? 0n) + (parkedStream?.vestedNotSynced ?? 0n),
      minRoundReward,
      totalReceived,
      totalClaimed,
    },
  };
}

function formatWaitRemaining(earliestClose: bigint, nowSec: bigint): string {
  const diff = earliestClose > nowSec ? Number(earliestClose - nowSec) : 0;
  if (diff <= 0) return "shortly";
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  if (mins === 0) return `in ${secs}s`;
  return secs > 0 ? `in ${mins}m ${secs}s` : `in ${mins}m`;
}

function isRoundTooEarlyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /round.?too.?early|RoundTooEarly|minimum.?round|5.?min/i.test(msg);
}

/**
 * Collect LP fees and sync rewards for a dividend token via HolderDividendPool.syncRewards().
 * For dividend tokens, only the pool may collect LP fees from LpLocker.
 * Handles "round too early" (before the 5-minute minimum window) gracefully without throwing.
 */
export { classifySyncResult, parseSyncReceiptOutcome, type SyncReceiptOutcome } from "./dividendSync";

export async function syncDividendPoolRewards({
  chainKey,
  walletClient,
  account,
  pool,
  onConfirm,
}: {
  chainKey: ChainKey;
  walletClient: WalletClient;
  account: Address;
  pool: Address;
  onConfirm?: (summary: string) => void;
}): Promise<SyncDividendResult> {
  const client = getPublicClient(chainKey);
  const before = await (
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "currentRoundInfo" }) as Promise<
      readonly [bigint, number | bigint, number | bigint, bigint, bigint, bigint, number | bigint]
    >
  ).catch(() => null);
  const beforeRoundId = before ? before[0] : null;
  const earliestClose = before ? BigInt(before[2]) : null;
  const nowSec = BigInt(Math.floor(Date.now() / 1000));

  try {
    await preflightContract(client, {
      account,
      address: pool,
      abi: holderDividendPoolAbi,
      functionName: "syncRewards",
    });
  } catch (err) {
    if (isRoundTooEarlyError(err)) {
      const when = earliestClose ? formatWaitRemaining(earliestClose, nowSec) : "after the 5-minute minimum window";
      return {
        txHash: null,
        roundClosed: false,
        tooEarly: true,
        earliestClose,
        message: `Round is not ready to close yet. Try again ${when}.`,
      };
    }
    throw err;
  }

  let gas = SYNC_REWARDS_MIN_GAS;
  try {
    const est = await client.estimateContractGas({
      account,
      address: pool,
      abi: holderDividendPoolAbi,
      functionName: "syncRewards",
    });
    gas = syncRewardsGasLimit(est);
  } catch {
    gas = SYNC_REWARDS_MIN_GAS;
  }

  const hash = await guarded({ walletClient, account, onConfirm }, { kind: "sync-dividends" }).writeContract({
    account,
    chain: viemChainFor(chainKey),
    address: pool,
    abi: holderDividendPoolAbi,
    functionName: "syncRewards",
    gas,
  });
  const receipt = await waitForSuccessfulReceipt(client, hash, "Sync fees");
  const receiptOutcome = parseSyncReceiptOutcome(pool, receipt.logs);

  const [after, minRoundReward] = await Promise.all([
    (
      client.readContract({
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "currentRoundInfo",
        blockNumber: receipt.blockNumber,
      }) as Promise<readonly [bigint, number | bigint, number | bigint, bigint, bigint, bigint, number | bigint]>
    ).catch(() => null),
    (
      client.readContract({
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "minRoundReward",
        blockNumber: receipt.blockNumber,
      }) as Promise<bigint>
    ).catch(() => 0n),
  ]);

  const classified = classifySyncResult({
    receiptOutcome,
    beforeRoundId,
    after,
    minRoundReward,
    fallbackEarliestClose: earliestClose,
    nowSec: BigInt(Math.floor(Date.now() / 1000)),
  });

  return {
    txHash: hash,
    ...classified,
  };
}
