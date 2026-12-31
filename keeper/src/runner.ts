/**
 * One keeper run:
 *  1. check chain id, gas price and keeper balance (abort on reserve or gas ceiling; warn below refill level; a high balance never stops the run)
 *  2. enumerate dividend tokens
 *  3. multi-address incremental log scans (Transfer + PayoutFailed) across all tokens/pools
 *     in 100-block chunks, with mid-scan checkpointing, address-list splitting, and soft time budget
 *  4. per-token (error-isolated with exponential backoff): syncRewards (2M+ gas, respects minRoundReward
 *     + treasury flow), reclaim expired (>90d) failed payouts, verify balances, and push batchClaimFor
 *     payouts (reading latest block when syncRewards just confirmed so round close + payout happen in 1 run)
 *  5. error-isolated standard-token LP fee collection when worthwhile
 *  6. error-isolated permissionless treasury fee sweep (native OKB + all allowed quotes)
 *  7. error-isolated auto-buyback phase (convertQuoteToBuyback + pokeBuyback; no-op until mainToken locked)
 *
 * Pending transactions halt further sends for the rest of the run (no nonce collision) and are NOT failures.
 */
import { formatEther, getAddress, keccak256, type Address, type Hex } from "viem";
import { factoryAbi, feeRouterAbi, lpLockerAbi, TRANSFER_TOPIC, v3PoolOracleAbi } from "./abis.js";
import type { DividendAdapter, PlannedCall, RewardAsset } from "./adapters.js";
import { encodeCall, readContract } from "./chain.js";
import { collectCall } from "./collect.js";
import { WOKB, type KeeperConfig } from "./config.js";
import { enumerateDividendTokens, listLaunchTokens, mapLimit, type DividendToken } from "./enumerate.js";
import { GasBudget } from "./gas.js";
import {
  applyTransfers,
  candidatesFromSeen,
  emptyScanState,
  excludedSet,
  holdersFromBalances,
  PAYOUT_FAILED_TOPIC,
  scanMultiAddressLogs,
  verifyBalances,
  ZERO,
  type HolderScanState,
  type MultiScanTarget,
} from "./holders.js";
import { estimateUncollectedLpFees } from "./lpfees.js";
import { clearParkedTokenFees, growPoolOracles, listLaunchPools, READS_AT_ONCE, type LaunchPool } from "./oracle.js";
import type { RpcClient } from "./rpc.js";
import {
  activeBuybackBackoff,
  activeTokenBackoff,
  clearBuybackBackoff,
  clearTokenBackoff,
  recordBuybackBackoff,
  emptyFailedPayoutState,
  failedPayoutStateFor,
  holderStateFor,
  loadState,
  recordTokenFailure,
  saveState,
  type FailedPayoutScanState,
  type KeeperState,
  type PendingTxState,
} from "./state.js";
import {
  loadThresholds,
  resolveThresholdFor,
  type LivePriceEntry,
  type PriceSourceKind,
  type ThresholdTable,
} from "./thresholds.js";
import { isBenign, revertReason, type TxExecutor, type TxOutcome } from "./tx.js";

const BUYBACK_BENIGN_REVERTS = [
  "MainTokenNotLocked",
  "CooldownNotElapsed",
  "BelowBuybackThreshold",
  "PartialFillTooSmall",
  "TwapUnavailable",
  "PriceOutOfRange",
  "QuoteRouteNotConfigured",
  "Slippage",
  "NoRoute",
];
/** Gas-safe oracle expansion chunk (~22k gas/slot -> 100 slots ≈ 2.2M gas, fits hot keeper reserve even at 1 gwei). */
const ORACLE_GROW_CHUNK = 100;
const DEFAULT_TARGET_ORACLE_CARDINALITY = 2000;

export interface TokenReport {
  token: Address;
  symbol: string;
  distributor: Address;
  holders: number;
  /** Payout candidates considered (equals holders unless the adapter uses ever-held addresses). */
  candidates?: number;
  excludedBalanceHolders: number;
  balanceMismatches: number;
  rescanned: boolean;
  rewards: { asset: RewardAsset; available: string }[];
  notes: string[];
  outcomes: TxOutcome[];
  error?: string;
}

export interface RunReport {
  dryRun: boolean;
  adapter: string;
  head: string;
  snapshotBlock: string;
  gasPriceWei: string;
  keeper: string | null;
  keeperBalanceWei: string | null;
  dividendTokens: number;
  tokens: TokenReport[];
  standardCollectionOutcomes: TxOutcome[];
  treasuryOutcomes: TxOutcome[];
  buybackOutcomes: TxOutcome[];
  /** Pool observation-cardinality growth transactions (review item 3). */
  oracleOutcomes: TxOutcome[];
  /** Parked pendingTokenFees clearing transactions (review item 3). */
  parkedFeeOutcomes: TxOutcome[];
  priceSources: Record<string, { source: PriceSourceKind; liveUsd?: number; staticUsd?: number | null }>;
  deferred: { label: string; reason: string }[];
  gasUsed: string;
  warnings: string[];
  /** Run-wide errors (enumeration failure, scan failure, etc.). Per-token errors live on tokens[].error. */
  errors: string[];
  aborted?: string;
}

export interface RunDeps {
  rpc: RpcClient;
  config: KeeperConfig;
  adapter: DividendAdapter;
  executor: TxExecutor;
  log?: (m: string) => void;
  /** Persist holder scan state (default true). Dry-run still updates the scan cache. */
  persistState?: boolean;
}

interface RawTokenInfo {
  token: Address;
  creator: Address;
  feeRecipient: Address;
  symbol: string;
  pool: Address;
  positionId: bigint;
  quote: Address;
}

/**
 * Fail the job ONLY for run-wide problems:
 *  - run aborted (low balance, balance cap, gas ceiling)
 *  - run-wide errors (RPC down, enumeration failed, multi-address log scan failed)
 *  - ALL dividend tokens failed in the same run
 *
 * A single failing token (when other tokens exist) is backed off & warned, NOT a job failure.
 * Pending transactions pause remaining sends for the run and are NOT failures.
 */
export function reportHasFailure(report: RunReport): boolean {
  if (report.aborted) return true;
  if (report.errors.length > 0) return true;
  if (report.dividendTokens > 0) {
    const tokenFailed = (t: TokenReport) =>
      Boolean(t.error) || t.outcomes.some((o) => o.status === "failed" || o.status === "reverted");
    const failedCount = report.tokens.filter(tokenFailed).length;
    if (failedCount >= report.dividendTokens) return true;
  }
  return false;
}

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reconcile a transaction saved before broadcast.
 * Rebroadcast the same signed bytes when they are stored. Clear a hash that was never sent and cannot be found.
 * Never sign a second payment while the saved hash can still land.
 */
async function recoverPendingTx(
  rpc: RpcClient,
  pending: PendingTxState,
  keeper: Address | null,
  txTimeoutMs: number,
): Promise<"confirmed" | "cleared" | "pending"> {
  const receipt = await rpc.getTransactionReceipt(pending.hash).catch(() => null);
  if (receipt) return "confirmed";
  if (!keeper) return "pending";

  const savedNonce = BigInt(pending.nonce);
  let latest: bigint;
  let sent: bigint;
  try {
    [latest, sent] = await Promise.all([
      rpc.getTransactionCount(keeper, "latest"),
      rpc.getTransactionCount(keeper, "pending"),
    ]);
  } catch {
    return "pending";
  }
  // A replacement already used this nonce. The old hash will never get a receipt.
  if (latest > savedNonce) return "cleared";

  const raw = pending.raw && /^0x[0-9a-fA-F]+$/.test(pending.raw) && keccak256(pending.raw as Hex).toLowerCase() === pending.hash.toLowerCase()
    ? (pending.raw as Hex)
    : null;
  const seen = await rpc.getTransaction(pending.hash).catch(() => null);
  // A replacement is already in the mempool. Wait for that nonce; do not rebroadcast the old bytes.
  if (!seen && sent > latest) return "pending";

  if (raw) {
    await rpc.sendRawTransaction(raw).catch(() => undefined);
    const until = Date.now() + Math.min(txTimeoutMs, 60_000);
    while (Date.now() < until) {
      const mined = await rpc.getTransactionReceipt(pending.hash).catch(() => null);
      if (mined) return "confirmed";
      const nonceNow = await rpc.getTransactionCount(keeper, "latest").catch(() => null);
      if (nonceNow !== null && nonceNow > savedNonce) return "cleared";
      await new Promise((r) => setTimeout(r, Math.min(2_000, txTimeoutMs)));
    }
    const late = await rpc.getTransactionReceipt(pending.hash).catch(() => null);
    if (late) return "confirmed";
    const nonceLate = await rpc.getTransactionCount(keeper, "latest").catch(() => null);
    if (nonceLate !== null && nonceLate > savedNonce) return "cleared";
    return "pending";
  }

  if (seen) return "pending";
  // The nonce is still unused and the node has no record of the hash, so the signed bytes never left this process.
  if (latest <= savedNonce && sent <= savedNonce) return "cleared";
  return "pending";
}

export async function runOnce(deps: RunDeps): Promise<RunReport> {
  const { rpc, config, adapter, executor } = deps;
  const log = deps.log ?? (() => {});
  const warnings: string[] = [];
  const errors: string[] = [];
  const deferred: RunReport["deferred"] = [];
  const standardCollectionOutcomes: TxOutcome[] = [];
  const treasuryOutcomes: TxOutcome[] = [];
  const buybackOutcomes: TxOutcome[] = [];
  const oracleOutcomes: TxOutcome[] = [];
  const parkedFeeOutcomes: TxOutcome[] = [];
  const deadlineMs = Date.now() + config.runTimeBudgetMs;

  const chainId = await rpc.chainId();
  if (chainId !== config.chainId) throw new Error(`RPC reports chain id ${chainId}, expected ${config.chainId}`);
  const head = await rpc.blockNumber();
  const snapshot = head > config.confirmations ? head - config.confirmations : 0n;
  const gasPrice = await rpc.getGasPrice();

  const keeper = executor.sender ?? null;
  let keeperBalance: bigint | null = null;
  if (keeper) keeperBalance = await rpc.getBalance(keeper);

  const report: RunReport = {
    dryRun: config.dryRun,
    adapter: adapter.name,
    head: head.toString(),
    snapshotBlock: snapshot.toString(),
    gasPriceWei: gasPrice.toString(),
    keeper,
    keeperBalanceWei: keeperBalance?.toString() ?? null,
    dividendTokens: 0,
    tokens: [],
    standardCollectionOutcomes,
    treasuryOutcomes,
    buybackOutcomes,
    oracleOutcomes,
    parkedFeeOutcomes,
    priceSources: {},
    deferred,
    gasUsed: "0",
    warnings,
    errors,
  };

  if (gasPrice > config.maxGasPriceWei) {
    report.aborted = `gas price ${gasPrice} wei above ceiling ${config.maxGasPriceWei} wei`;
    return report;
  }
  if (!config.dryRun) {
    if (!config.privateKey) throw new Error("Live execution requires OKPAD_KEEPER_PRIVATE_KEY");
    if (keeperBalance !== null && keeperBalance < config.minKeeperBalanceWei) {
      report.aborted = `keeper balance ${formatEther(keeperBalance)} OKB below reserve ${formatEther(config.minKeeperBalanceWei)} OKB`;
      return report;
    }
    if (keeperBalance !== null && keeperBalance < config.lowBalanceWarningWei) {
      warnings.push(
        `keeper balance ${formatEther(keeperBalance)} OKB below refill threshold ${formatEther(config.lowBalanceWarningWei)} OKB; refill soon`,
      );
    }
    if (config.maxKeeperBalanceWei !== null && keeperBalance !== null && keeperBalance > config.maxKeeperBalanceWei) {
      warnings.push(
        `keeper balance ${formatEther(keeperBalance)} OKB is above the optional ceiling ${formatEther(config.maxKeeperBalanceWei)} OKB; the keeper keeps running and keeps the funds`,
      );
    }
  } else if (config.maxKeeperBalanceWei !== null && keeperBalance !== null && keeperBalance > config.maxKeeperBalanceWei) {
    warnings.push(`keeper balance ${formatEther(keeperBalance)} OKB exceeds the optional ceiling`);
  }

  const budget = new GasBudget(
    {
      runGasBudget: config.runGasBudget,
      maxTxGas: config.maxTxGas,
      gasLimitBufferBps: config.gasLimitBufferBps,
      maxGasPriceWei: config.maxGasPriceWei,
      minKeeperBalanceWei: config.dryRun ? 0n : config.minKeeperBalanceWei,
    },
    gasPrice,
    keeperBalance ?? 10n ** 18n,
  );

  const state: KeeperState = loadState(config.statePath, config.chainId, config.addresses.factory);
  const thresholds: ThresholdTable = loadThresholds(config.thresholdsPath);
  const livePriceCache = new Map<string, LivePriceEntry>();
  const checkpoint = () => {
    if (deps.persistState !== false) saveState(config.statePath, state);
  };

  executor.setOnPrepared?.(({ hash, nonce, label, raw }) => {
    state.pendingTx = { hash, nonce: nonce.toString(), label, raw };
    checkpoint();
  });

  let pendingTxHash: string | null = null;
  if (!config.dryRun && state.pendingTx?.hash) {
    const recovered = await recoverPendingTx(rpc, state.pendingTx, keeper, config.txTimeoutMs);
    if (recovered === "cleared") {
      warnings.push(`saved transaction ${state.pendingTx.hash} is no longer pending; clearing it`);
      state.pendingTx = null;
      checkpoint();
    } else if (recovered === "confirmed") {
      state.pendingTx = null;
      checkpoint();
    } else {
      pendingTxHash = state.pendingTx.hash;
      warnings.push(`saved transaction ${state.pendingTx.hash} is still pending; not sending a replacement`);
    }
  }
  if (!config.dryRun && keeper) {
    try {
      const counts = () => Promise.all([rpc.getTransactionCount(keeper, "latest"), rpc.getTransactionCount(keeper, "pending")]);
      // The run for the other deployment may have ended a moment ago, so a transaction gets a minute to land.
      const until = Date.now() + Math.min(config.txTimeoutMs, 60_000);
      let [mined, sent] = await counts();
      while (sent > mined && Date.now() < until) {
        await new Promise((r) => setTimeout(r, Math.min(3_000, config.txTimeoutMs)));
        [mined, sent] = await counts();
      }
      if (sent > mined) {
        pendingTxHash = pendingTxHash ?? `nonce ${mined}`;
        errors.push(`an earlier transaction (nonce ${mined}) is still not confirmed, so nothing can be sent. If this stays, replace it from the keeper wallet with a higher gas price`);
      }
    } catch (error) {
      pendingTxHash = pendingTxHash ?? "nonce unknown";
      errors.push(`could not read keeper nonce: ${errMsg(error)}`);
    }
  }
  let anyFeeCollectionConfirmed = false;

  const runCall = async (call: PlannedCall, targetOutcomes: TxOutcome[]): Promise<TxOutcome | null> => {
    if (pendingTxHash !== null) {
      deferred.push({ label: call.label, reason: `paused after pending tx ${pendingTxHash}` });
      return null;
    }
    const req = { to: call.to, data: call.data, label: call.label, minGasLimit: call.minGasLimit };
    let estimate: bigint;
    try {
      estimate = await executor.simulate(req);
    } catch (error) {
      // execute() simulates again. A later success would send without a gas reservation.
      const reason = revertReason(error);
      const outcome: TxOutcome = isBenign(reason, call.benignReverts)
        ? { label: req.label, to: req.to, status: "skipped", reason }
        : { label: req.label, to: req.to, status: "failed", reason: `simulation failed: ${reason}` };
      targetOutcomes.push(outcome);
      return outcome;
    }
    const buffered = (estimate * config.gasLimitBufferBps + 9_999n) / 10_000n;
    const limit = call.minGasLimit && call.minGasLimit > buffered ? call.minGasLimit : buffered;
    const reason = budget.check(limit);
    if (reason) {
      deferred.push({ label: call.label, reason });
      return null;
    }
    budget.reserve(limit);
    const outcome = await executor.execute(req, call.benignReverts);
    if (outcome.status === "skipped" || outcome.status === "failed") budget.reserve(-limit);
    if (outcome.status === "pending") {
      pendingTxHash = outcome.hash ?? "unknown";
      warnings.push(`tx ${pendingTxHash} still pending; halting further sends for this run to avoid nonce collision`);
    } else if (outcome.hash && state.pendingTx?.hash === outcome.hash) {
      state.pendingTx = null;
      checkpoint();
    }
    targetOutcomes.push(outcome);
    return outcome;
  };

  try {
    let tokens: DividendToken[] = [];
    try {
      tokens = adapter.listDividendTokens
        ? await adapter.listDividendTokens({ rpc, config, block: snapshot, log })
        : await enumerateDividendTokens(rpc, config.addresses, snapshot);
      report.dividendTokens = tokens.length;
      log(`found ${tokens.length} dividend token(s) at block ${snapshot}`);
    } catch (error) {
      const msg = `dividend token enumeration failed: ${errMsg(error)}`;
      errors.push(msg);
      log(msg);
    }

    const dividendTokenSet = new Set(tokens.map((t) => t.token.toLowerCase()));

    // Phase A: Multi-address incremental scan of Transfer logs across all dividend tokens
    const holderComplete = new Map<string, boolean>();
    const holderRescanned = new Map<string, boolean>();
    if (adapter.paysHolders && tokens.length > 0) {
      try {
        const targets: MultiScanTarget<HolderScanState>[] = tokens.map((t) => ({
          address: t.token,
          state: holderStateFor(state, t.token),
          resetState: () => emptyScanState(),
          applyLogs: (s, logs) => {
            s.seen ??= {};
            applyTransfers(s.balances, logs, s.seen);
          },
        }));
        const scan = await scanMultiAddressLogs({
          rpc,
          targets,
          topic0: TRANSFER_TOPIC,
          startBlock: config.startBlock,
          toBlock: snapshot,
          chunkSize: config.chunkSize,
          maxBlocksPerRun: config.maxScanBlocksPerRun,
          deadlineMs,
          onCheckpoint: checkpoint,
        });
        for (const t of targets) {
          const k = t.address.toLowerCase();
          if (!t.state.seen || Object.keys(t.state.seen).length === 0) {
            t.state.seen = { ...(t.state.seen ?? {}) };
            for (const a of Object.keys(t.state.balances)) t.state.seen[a] = 1;
          }
          state.holders[k] = t.state;
          holderComplete.set(k, scan.complete.get(k) ?? false);
          holderRescanned.set(k, scan.rescanned.get(k) ?? false);
        }
        if (scan.stoppedEarly) {
          warnings.push(`holder Transfer log scan paused (budget used up, or the node is behind) after ${scan.chunksProcessed} chunks; will resume next tick`);
        }
      } catch (error) {
        const msg = `multi-address Transfer log scan failed: ${errMsg(error)}`;
        errors.push(msg);
        log(msg);
      }
    }

    // Phase B: Multi-address incremental scan of PayoutFailed logs across all dividend pools
    if (adapter.planReclaims && tokens.length > 0) {
      try {
        const fpTargets: MultiScanTarget<FailedPayoutScanState>[] = tokens.map((t) => ({
          address: t.distributor,
          state: failedPayoutStateFor(state, t.distributor),
          resetState: () => emptyFailedPayoutState(),
          applyLogs: (s, logs) => {
            for (const l of logs.filter((x) => !x.removed)) {
              if (l.topics[0]?.toLowerCase() !== PAYOUT_FAILED_TOPIC.toLowerCase() || l.topics.length < 2) continue;
              const user = ("0x" + l.topics[1]!.slice(26)).toLowerCase();
              if (user !== ZERO) s.users[user] = 1;
            }
          },
        }));
        const fpScan = await scanMultiAddressLogs({
          rpc,
          targets: fpTargets,
          topic0: PAYOUT_FAILED_TOPIC,
          startBlock: config.startBlock,
          toBlock: snapshot,
          chunkSize: config.chunkSize,
          maxBlocksPerRun: config.maxScanBlocksPerRun,
          deadlineMs,
          onCheckpoint: checkpoint,
        });
        for (const t of fpTargets) {
          state.failedPayouts![t.address.toLowerCase()] = t.state;
        }
        if (fpScan.stoppedEarly) {
          warnings.push(`PayoutFailed log scan paused cleanly at budget (${fpScan.chunksProcessed} chunks); will resume next tick`);
        }
      } catch (error) {
        const msg = `multi-address PayoutFailed log scan failed: ${errMsg(error)}`;
        errors.push(msg);
        log(msg);
      }
    }

    // Phase B2: Grow pool observation cardinality on active tokens before fees can park (isolated)
    let launchPools: LaunchPool[] = [];
    try {
      launchPools = await listLaunchPools(rpc, config, snapshot);
    } catch (error) {
      // Known pools are still served below, but a run that can't see new coins must not count as healthy.
      const msg = `launch pool listing failed: ${errMsg(error)}`;
      errors.push(msg);
      log(msg);
    }
    if (config.growPoolOracles && launchPools.length > 0) {
      try {
        await growPoolOracles({ rpc, config, snapshot, pools: launchPools, runCall, outcomes: oracleOutcomes, log });
      } catch (error) {
        const msg = `oracle growth phase failed: ${errMsg(error)}`;
        warnings.push(msg);
        log(msg);
      }
    }

    // Phase C: Per-token processing (isolated with exponential backoff; never stops other tokens)
    for (const t of tokens) {
      const tr: TokenReport = {
        token: t.token,
        symbol: t.symbol,
        distributor: t.distributor,
        holders: 0,
        excludedBalanceHolders: 0,
        balanceMismatches: 0,
        rescanned: holderRescanned.get(t.token.toLowerCase()) ?? false,
        rewards: [],
        notes: [],
        outcomes: [],
      };
      report.tokens.push(tr);

      const backoff = activeTokenBackoff(state, t.token);
      if (backoff) {
        tr.notes.push(
          `backed off until ${backoff.nextRetryAt} after ${backoff.consecutiveErrors} consecutive error(s): ${backoff.lastError}`,
        );
        warnings.push(`token ${t.token} skipped (backed off until ${backoff.nextRetryAt})`);
        continue;
      }

      try {
        const actx = { rpc, config, block: snapshot, log };
        let roundConfirmedNow = false;

        // C1. Round close / LP fee collection
        if (adapter.managesCollection && adapter.roundCalls) {
          const plan = await adapter.roundCalls(actx, t);
          tr.notes.push(plan.note);
          for (const call of plan.calls) {
            const outcome = await runCall(call, tr.outcomes);
            if (outcome?.status === "confirmed") {
              roundConfirmedNow = true;
              anyFeeCollectionConfirmed = true;
            }
            if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
              tr.notes.push("round close step " + outcome.status + "; continuing to payouts of already closed rounds");
            }
          }
        } else {
          const colOutcome = await runCall(collectCall(config.addresses.lpLocker, t), tr.outcomes);
          if (colOutcome?.status === "confirmed") anyFeeCollectionConfirmed = true;
          for (const call of await adapter.harvestCalls(actx, t)) {
            const hOutcome = await runCall(call, tr.outcomes);
            if (hOutcome?.status === "confirmed") {
              roundConfirmedNow = true;
              anyFeeCollectionConfirmed = true;
            }
          }
        }

        // C2. Expired failed-payout reclaim (>90d)
        if (adapter.planReclaims) {
          const fpState = failedPayoutStateFor(state, t.distributor);
          const trackedUsers = Object.keys(fpState.users).map((a) => getAddress(a));
          if (trackedUsers.length > 0) {
            const reclaimPlan = await adapter.planReclaims(actx, t, trackedUsers);
            tr.notes.push(...reclaimPlan.notes);
            for (const cleared of reclaimPlan.clearedUsers) {
              delete fpState.users[cleared.toLowerCase()];
            }
            for (const call of reclaimPlan.calls) {
              const outcome = await runCall(call, tr.outcomes);
              if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
                tr.notes.push(`stopped further reclaim batches after ${outcome.status}: ${call.label}`);
                break;
              }
            }
          }
        }

        if (!adapter.paysHolders) {
          tr.notes.push("adapter does not pay holders; skipping holder payouts");
          clearTokenBackoff(state, t.token);
          continue;
        }

        // C3. Holders & balance verification
        const tokenKey = t.token.toLowerCase();
        const hs = holderStateFor(state, t.token);
        if (!holderComplete.get(tokenKey)) {
          tr.notes.push(
            `cold-start holder scan in progress (checkpointed at block ${hs.lastBlock ?? "none"} / ${snapshot}); payouts deferred until caught up`,
          );
          continue;
        }

        const excluded = excludedSet([
          t.pool,
          t.distributor,
          config.addresses.lpLocker,
          config.addresses.feeRouter,
          config.addresses.factory,
          config.addresses.dividendFactory,
          config.addresses.taxRouter,
          config.positionManager,
          config.swapRouter,
          ...adapter.excludedHolders(t),
          ...config.excludedHolders,
        ]);
        const currentHolders = holdersFromBalances(hs.balances, excluded);
        const holders =
          adapter.candidateMode === "ever-held"
            ? candidatesFromSeen(hs, excluded).map((address) => ({
                address,
                balance: BigInt(hs.balances[address.toLowerCase()] ?? "0"),
              }))
            : currentHolders;
        tr.holders = currentHolders.length;
        tr.candidates = holders.length;
        tr.excludedBalanceHolders = Object.values(hs.balances).length - holders.length;

        if (config.verifyBalances) {
          const v = await verifyBalances(rpc, t.token, currentHolders, snapshot);
          tr.balanceMismatches = v.mismatches.length;
          if (v.mismatches.length > 0) {
            tr.notes.push(`balance replay mismatch for ${v.mismatches.length} holder(s); payouts skipped for this token`);
            // A node left transfers out. Scanning again is the only way to find the holders that are missing.
            state.holders[tokenKey] = { ...emptyScanState(), deploymentBlock: hs.deploymentBlock ?? null };
            throw new Error(`holder balances did not match the chain for ${v.mismatches.length} holder(s); scanning this token again`);
          }
        }

        // C4. Payouts — if syncRewards just confirmed in this run, read latest block so holders get paid in the same run!
        const payoutBlock = roundConfirmedNow ? await rpc.blockNumber() : snapshot;
        const payoutCtx = { rpc, config, block: payoutBlock, log };
        for (const asset of await adapter.rewardAssets(payoutCtx, t)) {
          const available = await adapter.availableRewards(payoutCtx, t, asset);
          tr.rewards.push({ asset, available: available.toString() });
          if (available === 0n) {
            tr.notes.push(`${asset}: nothing owed; skipping holder payouts`);
            continue;
          }
          const plan = await adapter.planPayouts(payoutCtx, t, asset, holders, available);
          tr.notes.push(...plan.notes);
          for (const call of plan.calls) {
            const outcome = await runCall(call, tr.outcomes);
            if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
              tr.notes.push(`stopped further ${asset} payout batches after ${outcome.status}: ${call.label}`);
              break;
            }
          }
        }

        const tokenHardFailure = tr.outcomes.find((o) => o.status === "failed" || o.status === "reverted");
        if (tokenHardFailure) {
          const b = recordTokenFailure(state, t.token, tokenHardFailure.reason ?? tokenHardFailure.status);
          warnings.push(`token ${t.token} tx ${tokenHardFailure.status}; backed off until ${b.nextRetryAt}`);
        } else {
          clearTokenBackoff(state, t.token);
        }
      } catch (error) {
        const msg = `token ${t.token} (pool ${t.distributor}) failed: ${errMsg(error)}`;
        tr.error = msg;
        const b = recordTokenFailure(state, t.token, errMsg(error));
        warnings.push(`${msg} (backed off until ${b.nextRetryAt})`);
        log(msg);
      }
    }

    // Phase D: Standard-token LP fee collection (isolated)
    if (config.collectStandardTokens) {
      try {
        const collected = await collectStandardTokenFees({
          rpc,
          config,
          snapshot,
          dividendTokenSet,
          thresholds,
          livePriceCache,
          runCall,
          outcomes: standardCollectionOutcomes,
          log,
        });
        if (collected) anyFeeCollectionConfirmed = true;
      } catch (error) {
        const msg = `standard-token collection phase failed: ${errMsg(error)}`;
        warnings.push(msg);
        log(msg);
      }
    }

    // Phase D2: Clear parked pendingTokenFees once the TWAP is available (isolated)
    if (config.clearParkedFees && launchPools.length > 0) {
      try {
        await clearParkedTokenFees({ rpc, config, pools: launchPools, runCall, outcomes: parkedFeeOutcomes, log, warnings });
      } catch (error) {
        const msg = `parked-fee clearing phase failed: ${errMsg(error)}`;
        warnings.push(msg);
        log(msg);
      }
    }

    // Refresh block if any LP fee collection just confirmed so treasury/buybacks sweep in the same run
    const postCollectBlock = anyFeeCollectionConfirmed ? await rpc.blockNumber() : snapshot;

    // Phase E: Permissionless treasury fee sweep (isolated)
    if (config.sweepTreasury) {
      try {
        await sweepTreasuryFees({
          rpc,
          config,
          snapshot: postCollectBlock,
          thresholds,
          livePriceCache,
          runCall,
          outcomes: treasuryOutcomes,
          log,
        });
      } catch (error) {
        const msg = `treasury sweep phase failed: ${errMsg(error)}`;
        warnings.push(msg);
        log(msg);
      }
    }

    // Phase F: Isolated auto-buyback phase (no-op until mainToken is locked)
    if (config.runBuybacks) {
      try {
        await runBuybackPhase({
          rpc,
          config,
          snapshot: postCollectBlock,
          thresholds,
          state,
          runCall,
          outcomes: buybackOutcomes,
          log,
        });
      } catch (error) {
        const msg = `buyback phase failed: ${errMsg(error)}`;
        warnings.push(msg);
        log(msg);
      }
    }

    // Merge price source audit trail from adapter + runner
    const adapterCache = (adapter as { livePriceCache?: Map<string, LivePriceEntry> }).livePriceCache;
    for (const cache of [adapterCache, livePriceCache]) {
      if (!cache) continue;
      for (const [k, v] of cache.entries()) {
        report.priceSources[k] = {
          source: v.source,
          ...(v.liveUsd !== undefined ? { liveUsd: v.liveUsd } : {}),
          ...(v.staticUsd !== undefined ? { staticUsd: v.staticUsd } : {}),
        };
      }
    }

    state.runs += 1;
    state.lastRunAt = new Date().toISOString();
  } finally {
    checkpoint();
  }

  report.gasUsed = budget.used.toString();
  return report;
}

async function listAllowedNonWokbQuotes(rpc: RpcClient, config: KeeperConfig, snapshot: bigint, thresholds: ThresholdTable): Promise<Address[]> {
  const quotes: Address[] = [];
  try {
    const qCount = await readContract<bigint>(rpc, config.addresses.factory, factoryAbi, "allowedQuoteCount", [], snapshot);
    for (let i = 0n; i < qCount; i++) {
      const q = getAddress(await readContract<Address>(rpc, config.addresses.factory, factoryAbi, "allowedQuotes", [i], snapshot));
      if (q.toLowerCase() !== WOKB.toLowerCase()) quotes.push(q);
    }
  } catch {
    for (const q of thresholds.quotes) {
      const a = getAddress(q.address);
      if (a.toLowerCase() !== WOKB.toLowerCase()) quotes.push(a);
    }
  }
  return quotes;
}

async function collectStandardTokenFees(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  snapshot: bigint;
  dividendTokenSet: Set<string>;
  thresholds: ThresholdTable;
  livePriceCache: Map<string, LivePriceEntry>;
  runCall: (call: PlannedCall, outcomes: TxOutcome[]) => Promise<TxOutcome | null>;
  outcomes: TxOutcome[];
  log: (m: string) => void;
}): Promise<boolean> {
  const { rpc, config, snapshot, dividendTokenSet, thresholds, livePriceCache, runCall, outcomes, log } = p;
  let anyConfirmed = false;
  let launches: Address[];
  try {
    launches = await listLaunchTokens(rpc, config.addresses.factory, snapshot);
  } catch {
    return false;
  }
  const waiting = await mapLimit(launches, READS_AT_ONCE, async (token) => {
    if (dividendTokenSet.has(token.toLowerCase())) return null;
    let info: RawTokenInfo;
    try {
      info = await readContract<RawTokenInfo>(rpc, config.addresses.factory, factoryAbi, "getTokenInfo", [token], snapshot);
    } catch {
      return null;
    }
    const quote = getAddress(info.quote);
    const lp = await estimateUncollectedLpFees(rpc, {
      lpLocker: config.addresses.lpLocker,
      positionManager: config.positionManager,
      token,
      pool: getAddress(info.pool),
      quote,
      block: snapshot,
    });
    if (!lp) log(`warn: LP fee estimate unavailable for standard token ${info.symbol} (${token})`);
    return lp && lp.quoteFees > 0n ? { token, info, quote, lp } : null;
  });
  for (const row of waiting) {
    if (!row) continue;
    const { token, info, quote, lp } = row;
    const minWorthwhile = await resolveThresholdFor(
      rpc,
      snapshot,
      thresholds,
      livePriceCache,
      quote,
      "roundClose",
      config,
    );
    if (minWorthwhile > 0n && lp.quoteFees < minWorthwhile) continue;
    log(`collecting LP fees for standard token ${info.symbol} (${token}): estQuoteFees=${lp.quoteFees}`);
    const out = await runCall(
      {
        kind: "collect",
        label: `collectFeesForToken (standard) ${info.symbol} (${token})`,
        to: config.addresses.lpLocker,
        data: encodeCall(lpLockerAbi, "collectFeesForToken", [token]),
        token,
        benignReverts: ["NothingToCollect", "UnknownToken"],
      },
      outcomes,
    );
    if (out?.status === "confirmed") anyConfirmed = true;
  }
  return anyConfirmed;
}

async function sweepTreasuryFees(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  snapshot: bigint;
  thresholds: ThresholdTable;
  livePriceCache: Map<string, LivePriceEntry>;
  runCall: (call: PlannedCall, outcomes: TxOutcome[]) => Promise<TxOutcome | null>;
  outcomes: TxOutcome[];
  log: (m: string) => void;
}): Promise<void> {
  const { rpc, config, snapshot, thresholds, livePriceCache, runCall, outcomes, log } = p;
  const fr = config.addresses.feeRouter;

  // Native OKB treasury fees (permissionless in fcc8ac5; only NothingToClaim is benign)
  try {
    const nativeFees = await readContract<bigint>(rpc, fr, feeRouterAbi, "treasuryFees", [], snapshot);
    if (nativeFees > 0n) {
      const minNative = await resolveThresholdFor(rpc, snapshot, thresholds, livePriceCache, WOKB, "holderPayout", config);
      if (nativeFees >= minNative) {
        log(`sweeping native treasury fees: ${nativeFees} wei`);
        await runCall(
          {
            kind: "collect",
            label: `claimTreasuryFees (native OKB, ${nativeFees} wei)`,
            to: fr,
            data: encodeCall(feeRouterAbi, "claimTreasuryFees"),
            token: WOKB,
            benignReverts: ["NothingToClaim"],
          },
          outcomes,
        );
      }
    }
  } catch {
    // FeeRouter view unavailable on mock.
  }

  const quotes = await listAllowedNonWokbQuotes(rpc, config, snapshot, thresholds);
  for (const quote of quotes) {
    try {
      const quoteFees = await readContract<bigint>(rpc, fr, feeRouterAbi, "treasuryFeesQuote", [quote], snapshot);
      if (quoteFees <= 0n) continue;
      const minQuote = await resolveThresholdFor(rpc, snapshot, thresholds, livePriceCache, quote, "holderPayout", config);
      if (quoteFees < minQuote) continue;
      log(`sweeping quote treasury fees for ${quote}: ${quoteFees}`);
      await runCall(
        {
          kind: "collect",
          label: `claimTreasuryFeesQuote ${quote} (${quoteFees})`,
          to: fr,
          data: encodeCall(feeRouterAbi, "claimTreasuryFeesQuote", [quote]),
          token: quote,
          benignReverts: ["NothingToClaim"],
        },
        outcomes,
      );
    } catch {
      // Skip quote if view unavailable.
    }
  }
}

async function runBuybackPhase(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  snapshot: bigint;
  thresholds: ThresholdTable;
  state: KeeperState;
  runCall: (call: PlannedCall, outcomes: TxOutcome[]) => Promise<TxOutcome | null>;
  outcomes: TxOutcome[];
  log: (m: string) => void;
}): Promise<void> {
  const { rpc, config, snapshot, thresholds, state, runCall, outcomes, log } = p;
  const fr = config.addresses.feeRouter;

  // No-op cleanly until mainToken is locked on FeeRouter
  let mainToken: Address;
  try {
    mainToken = getAddress(await readContract<Address>(rpc, fr, feeRouterAbi, "mainToken", [], snapshot));
  } catch {
    return;
  }
  if (mainToken.toLowerCase() === ZERO) return;

  // 1. Top up mainPool oracle cardinality toward TARGET_ORACLE_CARDINALITY (2000) in gas-safe chunks
  try {
    let targetCard = DEFAULT_TARGET_ORACLE_CARDINALITY;
    try {
      targetCard = Number(await readContract<number>(rpc, fr, feeRouterAbi, "TARGET_ORACLE_CARDINALITY", [], snapshot));
    } catch {
      // Fallback to 2000
    }
    const info = await readContract<RawTokenInfo>(rpc, config.addresses.factory, factoryAbi, "getTokenInfo", [mainToken], snapshot);
    const mainPool = getAddress(info.pool);
    if (mainPool.toLowerCase() !== ZERO) {
      const slot0 = await readContract<readonly [bigint, number, number, number, number, number, boolean]>(
        rpc,
        mainPool,
        v3PoolOracleAbi,
        "slot0",
        [],
        snapshot,
      );
      const currentNext = Number(slot0[4] ?? 0);
      if (currentNext < targetCard) {
        const nextTarget = Math.min(currentNext + ORACLE_GROW_CHUNK, targetCard);
        log(`growing mainPool oracle cardinality: ${currentNext} -> ${nextTarget} (target ${targetCard})`);
        await runCall(
          {
            kind: "harvest",
            label: `growMainPoolOracle (${currentNext} -> ${nextTarget})`,
            to: fr,
            data: encodeCall(feeRouterAbi, "growMainPoolOracle", [nextTarget]),
            token: mainToken,
            benignReverts: ["MainTokenNotLocked", "NoRoute"],
          },
          outcomes,
        );
      }
    }
  } catch {
    // Oracle top-up view unavailable on mock or older factory; proceed to conversions & buyback.
  }

  // 2. Convert accrued ERC-20 quote buyback reserves into OKB (1-hop or 2-hop via intermediate)
  //    Unconfigured routes (poolFee == 0, e.g. wGOOGLx/wMSTRx/wCRCLx) and PartialFillTooSmall
  //    are handled quietly with exponential backoff so they never spam or fail runs.
  const quotes = await listAllowedNonWokbQuotes(rpc, config, snapshot, thresholds);
  for (const quote of quotes) {
    if (activeBuybackBackoff(state, quote)) continue;
    try {
      const pending = await readContract<bigint>(rpc, fr, feeRouterAbi, "pendingBuybackQuote", [quote], snapshot);
      if (pending <= 0n) continue;
      // bbc6559 tuple: (intermediate, poolFee, secondPoolFee, maxDeviationBps, lastConvertTime, minQuoteAmount, maxQuoteAmount)
      const route = await readContract<readonly [Address, number, number, number, bigint, bigint, bigint]>(
        rpc,
        fr,
        feeRouterAbi,
        "quoteConversionRoutes",
        [quote],
        snapshot,
      );
      const poolFee = Number(route[1] ?? 0);
      const minQuoteAmount = BigInt(route[5] ?? 0n);
      if (poolFee === 0) {
        // Unconfigured route (e.g. wGOOGLx, wMSTRx, wCRCLx): quietly back off.
        recordBuybackBackoff(state, quote, "QuoteRouteNotConfigured");
        continue;
      }
      if (minQuoteAmount > 0n && pending < minQuoteAmount) continue;
      log(`converting quote buyback reserve for ${quote}: pending=${pending}`);
      const out = await runCall(
        {
          kind: "harvest",
          label: `convertQuoteToBuyback ${quote} (${pending})`,
          to: fr,
          data: encodeCall(feeRouterAbi, "convertQuoteToBuyback", [quote]),
          token: quote,
          benignReverts: BUYBACK_BENIGN_REVERTS,
        },
        outcomes,
      );
      if (out?.status === "skipped" && /PartialFillTooSmall|QuoteRouteNotConfigured/i.test(out.reason ?? "")) {
        recordBuybackBackoff(state, quote, out.reason ?? "skipped");
      } else if (out?.status === "confirmed" || out?.status === "simulated") {
        clearBuybackBackoff(state, quote);
      }
    } catch {
      // Skip quote if view unavailable.
    }
  }

  // 3. Poke OKB -> mainToken buyback when ready (caller reward is 0.00005 OKB; always execute when ready)
  if (activeBuybackBackoff(state, "poke")) return;
  try {
    const canPoke = await readContract<readonly [boolean, bigint, bigint]>(
      rpc,
      fr,
      feeRouterAbi,
      "canPokeBuyback",
      [],
      snapshot,
    );
    const ready = Boolean(canPoke[0]);
    const clipAmount = BigInt(canPoke[1] ?? 0n);
    if (!ready || clipAmount <= 0n) return;
    log(`poking auto-buyback: clipAmount=${clipAmount} wei`);
    const out = await runCall(
      {
        kind: "harvest",
        label: `pokeBuyback (${clipAmount} wei)`,
        to: fr,
        data: encodeCall(feeRouterAbi, "pokeBuyback"),
        token: mainToken,
        benignReverts: BUYBACK_BENIGN_REVERTS,
      },
      outcomes,
    );
    if (out?.status === "skipped" && /PartialFillTooSmall/i.test(out.reason ?? "")) {
      recordBuybackBackoff(state, "poke", out.reason ?? "PartialFillTooSmall");
    } else if (out?.status === "confirmed" || out?.status === "simulated") {
      clearBuybackBackoff(state, "poke");
    }
  } catch {
    // FeeRouter does not expose canPokeBuyback yet.
  }
}
