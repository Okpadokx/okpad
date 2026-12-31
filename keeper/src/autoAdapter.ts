/**
 * Adapter for automatic (no-staking) holder dividends with backward-looking,
 * time-weighted rounds computed on-chain (/workspace/okpad-auto-pool/contracts/src/HolderDividendPool.sol).
 *
 * Per dividend pool, each poll:
 *   1. Estimate holder-side fees accrued for the current round:
 *        70% of uncollected LP fees (read from the locked V3 position)
 *        + fees already credited to the pool in FeeRouter
 *        + rewards sitting in the pool waiting for the next round (currentRoundInfo.waitingRewards)
 *   2. Read the pool's on-chain minRoundReward() floor and MIN_COLLECT_GAS() constant.
 *   3. Call pool.syncRewards() with at least 2,000,000 gas (above MIN_COLLECT_GAS = 1,500,000
 *      + intrinsic/calldata margin) when either:
 *        (a) accrued rewards reach max(keeperThreshold, pool.minRoundReward()), the minimum
 *            round length has elapsed, and eligible weight > 0 (closes the round), OR
 *        (b) uncollected LP fees alone reach the ~$1.50 threshold, so treasury/buyback fees
 *            still flow even while the dividend round waits for minRoundReward or MIN_ROUND_DURATION.
 *   4. Read pool.batchPendingRewards(candidates) in chunks of 200 and push to holders at or
 *      above the payout threshold (~$0.15) via pool.batchClaimFor(batch) (default batch 50).
 *   5. Reclaim failed payouts older than EXPIRY_DURATION (90 days) via pool.batchReclaimExpired(users).
 */
import { decodeFunctionResult, getAddress, parseAbi, type Address, type Hex } from "viem";
import { encodeCall, readContract } from "./chain.js";
import { erc20Abi, feeRouterAbi } from "./abis.js";
import { WOKB, type KeeperConfig } from "./config.js";
import type { DividendToken } from "./enumerate.js";
import { chunk } from "./allocate.js";
import { minPayoutCoveringGas } from "./gas.js";
import { estimateUncollectedLpFees } from "./lpfees.js";
import {
  loadThresholds,
  resolveThresholdFor,
  thresholdFor,
  type LivePriceEntry,
  type ThresholdTable,
} from "./thresholds.js";
import {
  NATIVE,
  type AdapterContext,
  type DividendAdapter,
  type PlannedCall,
  type PayoutPlan,
  type RewardAsset,
} from "./adapters.js";

/** Minimum gas limit for syncRewards() (pool MIN_COLLECT_GAS is 1,500,000; floor at 2,000,000). */
export const SYNC_REWARDS_MIN_GAS = 2_000_000n;
/** Margin added if an on-chain pool reports a higher MIN_COLLECT_GAS(). */
const COLLECT_GAS_MARGIN = 300_000n;
/** Default fallback expiry duration (90 days in seconds). */
export const DEFAULT_EXPIRY_DURATION = 90n * 24n * 3600n;

export const dividendPoolAbi = parseAbi([
  "function launchToken() view returns (address)",
  "function rewardAsset() view returns (address)",
  "function v3Pool() view returns (address)",
  "function totalEligibleSupply() view returns (uint256)",
  "function isExcluded(address account) view returns (bool)",
  "function pendingRewards(address user) view returns (uint256)",
  "function batchPendingRewards(address[] users) view returns (uint256[] amounts)",
  "function MIN_COLLECT_GAS() view returns (uint256)",
  "function EXPIRY_DURATION() view returns (uint256)",
  "function minRoundReward() view returns (uint256)",
  "function failedPayoutOf(address user) view returns (uint256 amount, uint64 failedAt)",
  "function currentRoundInfo() view returns (uint256 roundId, uint64 roundStart, uint64 earliestClose, uint256 liveTotalWeight, uint256 waitingRewards, uint256 lastRoundAmount, uint64 lastClosedAt)",
  "function roundInfo(uint256 roundId) view returns (uint256 rewardPerWeight, uint256 accAtEnd, uint64 startTime, uint64 endTime, uint256 totalWeight, uint256 distributed)",
  "function roundCount() view returns (uint256)",
  "function roundWeight(address user) view returns (uint256 userWeight, uint256 totalWeight)",
  "function streamInfo() view returns (address asset, uint256 accRewardPerShare, uint256 streamTotal, uint256 streamDistributed, uint64 streamStart, uint64 periodFinish, uint256 undistributed, uint256 totalReceived, uint256 totalClaimed, uint256 eligibleSupply)",
  "function syncRewards() returns (uint256 newlyArrived)",
  "function claimFor(address user) returns (uint256 amount)",
  "function batchClaimFor(address[] users) returns (uint256 paidCount, uint256 totalPaid)",
  "function reclaimExpired(address user) returns (uint256 reclaimed)",
  "function batchReclaimExpired(address[] users) returns (uint256 reclaimedCount, uint256 totalReclaimed)",
  "error InsufficientGasForCollection()",
  "error CollectionFailed()",
  "error PayoutNotExpired()",
  "error EmptyBatch()",
  "event PayoutFailed(address indexed user, address indexed rewardAsset, uint256 amount)",
  "event ExpiredPayoutReclaimed(address indexed user, address indexed rewardAsset, uint256 amount)",
  "event RewardsClaimed(address indexed user, address indexed rewardAsset, uint256 amount, address indexed caller)",
]);

export const autoDividendFactoryAbi = parseAbi([
  "function poolOf(address launchToken) view returns (address)",
  "function poolCount() view returns (uint256)",
  "function poolAt(uint256 index) view returns (address)",
  "function lpLocker() view returns (address)",
]);

/** Share of collected fees routed to the dividend pool (creator share), in bps. */
export const HOLDER_SHARE_BPS = 7000n;

export class AutoDividendAdapter implements DividendAdapter {
  readonly name = "auto-dividend";
  readonly paysHolders = true;
  readonly candidateMode = "ever-held" as const;
  readonly managesCollection = true;
  private thresholds: ThresholdTable;
  readonly livePriceCache = new Map<string, LivePriceEntry>();

  constructor(private readonly config: KeeperConfig) {
    this.thresholds = loadThresholds(config.thresholdsPath);
  }

  /** Enumerate from HolderDividendFactory.poolCount()/poolAt(i) -> pool.launchToken(). */
  async listDividendTokens(ctx: AdapterContext): Promise<DividendToken[]> {
    const { rpc, block } = ctx;
    const df = this.config.addresses.dividendFactory;
    const count = await readContract<bigint>(rpc, df, autoDividendFactoryAbi, "poolCount", [], block);
    const out: DividendToken[] = [];
    for (let i = 0n; i < count; i++) {
      const distributor = getAddress(await readContract<Address>(rpc, df, autoDividendFactoryAbi, "poolAt", [i], block));
      const token = getAddress(await readContract<Address>(rpc, distributor, dividendPoolAbi, "launchToken", [], block));
      const v3Pool = getAddress(await readContract<Address>(rpc, distributor, dividendPoolAbi, "v3Pool", [], block));
      out.push({
        token,
        distributor,
        quote: "0x0000000000000000000000000000000000000000",
        pool: v3Pool,
        creator: "0x0000000000000000000000000000000000000000",
        positionId: 0n,
        distributorDeployed: true,
        symbol: token.slice(0, 8),
      });
    }
    return out;
  }

  async rewardAssetOf(ctx: AdapterContext, t: DividendToken): Promise<RewardAsset> {
    const a = getAddress(await readContract<Address>(ctx.rpc, t.distributor, dividendPoolAbi, "rewardAsset", [], ctx.block));
    return a === "0x0000000000000000000000000000000000000000" ? NATIVE : a;
  }

  async rewardAssets(ctx: AdapterContext, t: DividendToken): Promise<RewardAsset[]> {
    return [await this.rewardAssetOf(ctx, t)];
  }

  private quoteOfAsset(asset: RewardAsset): Address {
    return asset === NATIVE ? WOKB : asset;
  }

  async roundCloseThreshold(ctx: AdapterContext, asset: RewardAsset): Promise<bigint> {
    return resolveThresholdFor(
      ctx.rpc,
      ctx.block,
      this.thresholds,
      this.livePriceCache,
      this.quoteOfAsset(asset),
      "roundClose",
      this.config,
    );
  }

  async minPayoutFor(ctx: AdapterContext, asset: RewardAsset): Promise<bigint> {
    return resolveThresholdFor(
      ctx.rpc,
      ctx.block,
      this.thresholds,
      this.livePriceCache,
      this.quoteOfAsset(asset),
      "holderPayout",
      this.config,
    );
  }

  minPayout(asset: RewardAsset): bigint {
    return thresholdFor(this.thresholds, this.quoteOfAsset(asset), "holderPayout", this.config);
  }

  private async creditedInFeeRouter(ctx: AdapterContext, t: DividendToken, asset: RewardAsset): Promise<bigint> {
    const fr = this.config.addresses.feeRouter;
    if (asset === NATIVE) {
      return readContract<bigint>(ctx.rpc, fr, feeRouterAbi, "creatorFees", [t.distributor], ctx.block);
    }
    return readContract<bigint>(ctx.rpc, fr, feeRouterAbi, "creatorFeesQuote", [t.distributor, asset], ctx.block);
  }

  private async undistributedInPool(ctx: AdapterContext, t: DividendToken): Promise<bigint> {
    try {
      const info = await readContract<readonly bigint[]>(ctx.rpc, t.distributor, dividendPoolAbi, "streamInfo", [], ctx.block);
      return BigInt(info[6] ?? 0n);
    } catch {
      return 0n;
    }
  }

  private async poolMinCollectGas(ctx: AdapterContext, t: DividendToken): Promise<bigint> {
    try {
      const g = BigInt(await readContract<bigint>(ctx.rpc, t.distributor, dividendPoolAbi, "MIN_COLLECT_GAS", [], ctx.block));
      const needed = g + COLLECT_GAS_MARGIN;
      return needed > SYNC_REWARDS_MIN_GAS ? needed : SYNC_REWARDS_MIN_GAS;
    } catch {
      return SYNC_REWARDS_MIN_GAS;
    }
  }

  private async poolMinRoundReward(ctx: AdapterContext, t: DividendToken): Promise<bigint> {
    try {
      return BigInt(await readContract<bigint>(ctx.rpc, t.distributor, dividendPoolAbi, "minRoundReward", [], ctx.block));
    } catch {
      return 0n;
    }
  }

  /**
   * Decide whether to call syncRewards():
   *  - Closes the round when accrued >= max(keeperThreshold, pool.minRoundReward()),
   *    minimum round length has elapsed, and eligible weight > 0.
   *  - Also calls syncRewards() when uncollected LP fees alone reach the ~$1.50 threshold
   *    so treasury & buyback fees keep flowing even if the dividend round stays open.
   */
  async roundCalls(ctx: AdapterContext, t: DividendToken): Promise<{ calls: PlannedCall[]; note: string }> {
    const asset = await this.rewardAssetOf(ctx, t);
    const quote = this.quoteOfAsset(asset);
    const credited = await this.creditedInFeeRouter(ctx, t, asset);
    let undistributed = await this.undistributedInPool(ctx, t);
    let earliestClose: bigint | null = null;
    let liveWeight: bigint | null = null;
    try {
      const ri = await readContract<readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint]>(
        ctx.rpc,
        t.distributor,
        dividendPoolAbi,
        "currentRoundInfo",
        [],
        ctx.block,
      );
      earliestClose = BigInt(ri[2]);
      liveWeight = BigInt(ri[3]);
      undistributed = BigInt(ri[4]);
    } catch {
      // Older pool without currentRoundInfo: rely on streamInfo.
    }
    const lp = await estimateUncollectedLpFees(ctx.rpc, {
      lpLocker: this.config.addresses.lpLocker,
      positionManager: this.config.positionManager,
      token: t.token,
      pool: t.pool,
      quote,
      block: ctx.block,
    });
    if (!lp) {
      ctx.log?.(`warn: LP fee estimate unavailable for ${t.token} (pool ${t.pool})`);
    }
    const lpHolderShare = lp ? (lp.quoteFees * HOLDER_SHARE_BPS) / 10_000n : 0n;
    const accrued = credited + undistributed + lpHolderShare;
    const keeperThreshold = await this.roundCloseThreshold(ctx, asset);
    const onchainMinRound = await this.poolMinRoundReward(ctx, t);
    const effectiveThreshold = onchainMinRound > keeperThreshold ? onchainMinRound : keeperThreshold;
    const minGas = await this.poolMinCollectGas(ctx, t);

    const base =
      String(asset) +
      ": accruedForRound=" +
      accrued +
      " (lpHolderShare=" +
      (lp ? lpHolderShare : "unavailable") +
      " credited=" +
      credited +
      " waiting=" +
      undistributed +
      ") roundCloseThreshold=" +
      effectiveThreshold +
      (onchainMinRound > 0n ? " (onchainMinRoundReward=" + onchainMinRound + ")" : "");

    const uncollectedMeaningful = Boolean(
      lp && lp.quoteFees > 0n && (keeperThreshold === 0n || lp.quoteFees >= keeperThreshold),
    );

    const makeSyncCall = (reason: string): { calls: PlannedCall[]; note: string } => ({
      calls: [
        {
          kind: "harvest",
          label: "syncRewards (" + reason + ") " + t.distributor,
          to: t.distributor,
          data: encodeCall(dividendPoolAbi, "syncRewards"),
          token: t.token,
          asset,
          minGasLimit: minGas,
          // syncRewards() does not revert when a round is too short; InsufficientGasForCollection
          // and CollectionFailed are real failures that must be reported, not skipped.
          benignReverts: [],
        },
      ],
      note: base + "; " + reason,
    });

    const canCloseByAmount = effectiveThreshold > 0n ? accrued >= effectiveThreshold : accrued > 0n;
    const hasWeight = liveWeight === null || liveWeight > 0n;
    let timeElapsed = true;
    if (earliestClose !== null) {
      const now = await this.blockTimestamp(ctx);
      if (now < earliestClose) timeElapsed = false;
    }

    if (canCloseByAmount && hasWeight && timeElapsed) {
      return makeSyncCall("collect LP fees + close round");
    }
    if (uncollectedMeaningful) {
      return makeSyncCall("collect LP fees for treasury flow; round stays open");
    }
    if (!canCloseByAmount) {
      return { calls: [], note: base + (accrued === 0n ? "; nothing accrued" : "; below threshold, round left open") };
    }
    if (!hasWeight) {
      return { calls: [], note: base + "; no eligible weight, fees carry over" };
    }
    return {
      calls: [],
      note: base + "; minimum round length not elapsed (earliest close " + earliestClose + ")",
    };
  }

  private async blockTimestamp(ctx: AdapterContext): Promise<bigint> {
    const b = await ctx.rpc.request<{ timestamp: string } | null>("eth_getBlockByNumber", ["0x" + ctx.block.toString(16), false]);
    return b ? BigInt(b.timestamp) : BigInt(Math.floor(Date.now() / 1000));
  }

  async harvestCalls(): Promise<PlannedCall[]> {
    return [];
  }

  async availableRewards(ctx: AdapterContext, t: DividendToken, asset: RewardAsset): Promise<bigint> {
    if (asset === NATIVE) return ctx.rpc.getBalance(t.distributor, ctx.block);
    return readContract<bigint>(ctx.rpc, asset, erc20Abi, "balanceOf", [t.distributor], ctx.block);
  }

  /** Read pending rewards for candidates in chunks of 200. */
  async pendingFor(ctx: AdapterContext, t: DividendToken, candidates: Address[]): Promise<Map<string, bigint>> {
    const out = new Map<string, bigint>();
    for (const part of chunk(candidates, 200)) {
      const data = encodeCall(dividendPoolAbi, "batchPendingRewards", [part]);
      const raw = await ctx.rpc.call({ to: t.distributor, data }, ctx.block);
      const amounts = decodeFunctionResult({ abi: dividendPoolAbi, functionName: "batchPendingRewards", data: raw as Hex }) as readonly bigint[];
      part.forEach((a, i) => out.set(a.toLowerCase(), BigInt(amounts[i] ?? 0n)));
    }
    return out;
  }

  async planPayouts(ctx: AdapterContext, t: DividendToken, asset: RewardAsset, holders: { address: Address; balance: bigint }[]): Promise<PayoutPlan> {
    const candidates = holders.map((h) => h.address);
    const pending = await this.pendingFor(ctx, t, candidates);
    const threshold = await this.minPayoutFor(ctx, asset);
    const gasPrice = await ctx.rpc.getGasPrice();
    const min = minPayoutCoveringGas(threshold, gasPrice, asset === NATIVE);
    const payable_ = candidates.filter((a) => {
      const p = pending.get(a.toLowerCase()) ?? 0n;
      return p > 0n && p >= min;
    });
    const total = payable_.reduce((s, a) => s + (pending.get(a.toLowerCase()) ?? 0n), 0n);
    const withPending = candidates.filter((a) => (pending.get(a.toLowerCase()) ?? 0n) > 0n).length;
    const notes = [
      String(asset) + ": candidates=" + candidates.length + " withPending=" + withPending + " payable=" + payable_.length +
        " holderPayoutThreshold=" + min + " totalToPush=" + total,
    ];
    if (payable_.length === 0) {
      notes.push(String(asset) + ": nothing owed at or above the payout floor; skipping holder payouts");
      return { calls: [], notes };
    }
    const calls: PlannedCall[] = chunk(payable_, this.config.batchSize).map((batch, i) => ({
      kind: "payout" as const,
      label: "batchClaimFor " + t.distributor + " batch " + (i + 1) + " (" + batch.length + " holders)",
      to: t.distributor,
      data: encodeCall(dividendPoolAbi, "batchClaimFor", [batch]),
      token: t.token,
      asset,
      payouts: batch.map((a) => ({ address: a, amount: pending.get(a.toLowerCase()) ?? 0n })),
    }));
    return { calls, notes };
  }

  /**
   * Plan batchReclaimExpired() calls for failed payouts older than EXPIRY_DURATION (90 days).
   * Returns any users whose failedPayoutOf(user).amount is now 0 so the caller can prune them.
   */
  async planReclaims(
    ctx: AdapterContext,
    t: DividendToken,
    failedUsers: Address[],
  ): Promise<{ calls: PlannedCall[]; notes: string[]; clearedUsers: Address[] }> {
    if (failedUsers.length === 0) return { calls: [], notes: [], clearedUsers: [] };
    let expiryDuration = DEFAULT_EXPIRY_DURATION;
    try {
      expiryDuration = BigInt(
        await readContract<bigint>(ctx.rpc, t.distributor, dividendPoolAbi, "EXPIRY_DURATION", [], ctx.block),
      );
    } catch {
      // Fall back to 90 days if constant getter is absent.
    }
    const now = await this.blockTimestamp(ctx);
    const expired: Address[] = [];
    const clearedUsers: Address[] = [];
    let pendingNotExpired = 0;

    for (const user of failedUsers) {
      try {
        const res = await readContract<readonly [bigint, bigint]>(
          ctx.rpc,
          t.distributor,
          dividendPoolAbi,
          "failedPayoutOf",
          [user],
          ctx.block,
        );
        const amount = BigInt(res[0] ?? 0n);
        const failedAt = BigInt(res[1] ?? 0n);
        if (amount === 0n) {
          clearedUsers.push(user);
        } else if (failedAt > 0n && now >= failedAt + expiryDuration) {
          expired.push(user);
        } else {
          pendingNotExpired++;
        }
      } catch {
        // Older pool without failedPayoutOf: skip cleanly.
        return { calls: [], notes: [], clearedUsers: [] };
      }
    }

    const calls: PlannedCall[] = chunk(expired, this.config.batchSize).map((batch, i) => ({
      kind: "reclaim" as const,
      label: "batchReclaimExpired " + t.distributor + " batch " + (i + 1) + " (" + batch.length + " users)",
      to: t.distributor,
      data: encodeCall(dividendPoolAbi, "batchReclaimExpired", [batch]),
      token: t.token,
      benignReverts: ["PayoutNotExpired", "EmptyBatch"],
    }));

    const notes: string[] = [];
    if (expired.length > 0 || pendingNotExpired > 0) {
      notes.push(
        "failedPayouts: tracked=" + failedUsers.length + " expired=" + expired.length +
          " waitingExpiry=" + pendingNotExpired + " cleared=" + clearedUsers.length,
      );
    }
    return { calls, notes, clearedUsers };
  }

  excludedHolders(t: DividendToken): Address[] {
    return [t.distributor, t.pool];
  }
}
