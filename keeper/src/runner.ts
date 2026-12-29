/**
 * One keeper run:
 *  1. check chain id, gas price and keeper balance (abort on cap/reserve; warn below refill level)
 *  2. enumerate dividend tokens
 *  3. multi-address incremental log scans (Transfer + PayoutFailed) across all tokens/pools
 *     in 100-block chunks, with mid-scan checkpointing and soft wall-clock time budget
 *  4. per-token (error-isolated): syncRewards (2M+ gas, respects minRoundReward + treasury flow),
 *     reclaim expired (>90d) failed payouts, verify balances, push batchClaimFor payouts
 *  5. error-isolated standard-token LP fee collection when worthwhile
 *  6. error-isolated permissionless treasury fee sweep (native OKB + all allowed quotes)
 *
 * If any transaction times out as "pending", all further sends in the run are halted so
 * nonces never collide.
 */
import { formatEther, getAddress, type Address } from "viem";
import { factoryAbi, feeRouterAbi, lpLockerAbi, TRANSFER_TOPIC } from "./abis.js";
import type { DividendAdapter, PlannedCall, RewardAsset } from "./adapters.js";
import { encodeCall, readContract } from "./chain.js";
import { collectCall } from "./collect.js";
import { WOKB, type KeeperConfig } from "./config.js";
import { enumerateDividendTokens, type DividendToken } from "./enumerate.js";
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
import type { RpcClient } from "./rpc.js";
import {
  emptyFailedPayoutState,
  failedPayoutStateFor,
  holderStateFor,
  loadState,
  saveState,
  type FailedPayoutScanState,
  type KeeperState,
} from "./state.js";
import {
  loadThresholds,
  resolveThresholdFor,
  type LivePriceEntry,
  type PriceSourceKind,
  type ThresholdTable,
} from "./thresholds.js";
import type { TxExecutor, TxOutcome } from "./tx.js";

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
  priceSources: Record<string, { source: PriceSourceKind; liveUsd?: number; staticUsd?: number | null }>;
  deferred: { label: string; reason: string }[];
  gasUsed: string;
  warnings: string[];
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

export function reportHasFailure(report: RunReport): boolean {
  if (report.aborted) return true;
  if (report.errors.length > 0) return true;
  const bad = (o: TxOutcome) => o.status === "failed" || o.status === "reverted" || o.status === "pending";
  if (report.standardCollectionOutcomes.some(bad)) return true;
  if (report.treasuryOutcomes.some(bad)) return true;
  for (const t of report.tokens) {
    if (t.error) return true;
    if (t.outcomes.some(bad)) return true;
  }
  return false;
}

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runOnce(deps: RunDeps): Promise<RunReport> {
  const { rpc, config, adapter, executor } = deps;
  const log = deps.log ?? (() => {});
  const warnings: string[] = [];
  const errors: string[] = [];
  const deferred: RunReport["deferred"] = [];
  const standardCollectionOutcomes: TxOutcome[] = [];
  const treasuryOutcomes: TxOutcome[] = [];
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
    if (keeperBalance !== null && keeperBalance > config.maxKeeperBalanceWei) {
      report.aborted = `keeper balance ${formatEther(keeperBalance)} OKB exceeds the low-balance cap ${formatEther(config.maxKeeperBalanceWei)} OKB; keep only gas money on the keeper`;
      return report;
    }
    if (keeperBalance !== null && keeperBalance < config.minKeeperBalanceWei) {
      report.aborted = `keeper balance ${formatEther(keeperBalance)} OKB below reserve ${formatEther(config.minKeeperBalanceWei)} OKB`;
      return report;
    }
    if (keeperBalance !== null && keeperBalance < config.lowBalanceWarningWei) {
      warnings.push(
        `keeper balance ${formatEther(keeperBalance)} OKB below refill threshold ${formatEther(config.lowBalanceWarningWei)} OKB; refill soon`,
      );
    }
  } else if (keeperBalance !== null && keeperBalance > config.maxKeeperBalanceWei) {
    warnings.push(`keeper balance ${formatEther(keeperBalance)} OKB exceeds the low-balance cap`);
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

  let pendingTxHash: string | null = null;

  const runCall = async (call: PlannedCall, targetOutcomes: TxOutcome[]): Promise<TxOutcome | null> => {
    if (pendingTxHash !== null) {
      deferred.push({ label: call.label, reason: `paused after pending tx ${pendingTxHash}` });
      return null;
    }
    const req = { to: call.to, data: call.data, label: call.label, minGasLimit: call.minGasLimit };
    let estimate: bigint;
    try {
      estimate = await executor.simulate(req);
    } catch {
      const outcome = await executor.execute(req, call.benignReverts);
      if (outcome.status === "pending") pendingTxHash = outcome.hash ?? "unknown";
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
          warnings.push(`holder Transfer log scan paused cleanly at budget (${scan.chunksProcessed} chunks); will resume next tick`);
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

    // Phase C: Per-token processing (strictly isolated so one bad token never blocks others)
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

      try {
        const actx = { rpc, config, block: snapshot, log };

        // C1. Round close / LP fee collection
        if (adapter.managesCollection && adapter.roundCalls) {
          const plan = await adapter.roundCalls(actx, t);
          tr.notes.push(plan.note);
          for (const call of plan.calls) {
            const outcome = await runCall(call, tr.outcomes);
            if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
              tr.notes.push("round close step " + outcome.status + "; continuing to payouts of already closed rounds");
            }
          }
        } else {
          await runCall(collectCall(config.addresses.lpLocker, t), tr.outcomes);
          for (const call of await adapter.harvestCalls(actx, t)) {
            await runCall(call, tr.outcomes);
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
            continue;
          }
        }

        // C4. Payouts
        for (const asset of await adapter.rewardAssets(actx, t)) {
          const available = await adapter.availableRewards(actx, t, asset);
          tr.rewards.push({ asset, available: available.toString() });
          const plan = await adapter.planPayouts(actx, t, asset, holders, available);
          tr.notes.push(...plan.notes);
          for (const call of plan.calls) {
            const outcome = await runCall(call, tr.outcomes);
            if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
              tr.notes.push(`stopped further ${asset} payout batches after ${outcome.status}: ${call.label}`);
              break;
            }
          }
        }
      } catch (error) {
        const msg = `token ${t.token} (pool ${t.distributor}) failed: ${errMsg(error)}`;
        tr.error = msg;
        errors.push(msg);
        log(msg);
      }
    }

    // Phase D: Standard-token LP fee collection (isolated)
    if (config.collectStandardTokens) {
      try {
        await collectStandardTokenFees({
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
      } catch (error) {
        const msg = `standard-token collection phase failed: ${errMsg(error)}`;
        errors.push(msg);
        log(msg);
      }
    }

    // Phase E: Permissionless treasury fee sweep (isolated)
    if (config.sweepTreasury) {
      try {
        await sweepTreasuryFees({
          rpc,
          config,
          snapshot,
          thresholds,
          livePriceCache,
          runCall,
          outcomes: treasuryOutcomes,
          log,
        });
      } catch (error) {
        const msg = `treasury sweep phase failed: ${errMsg(error)}`;
        errors.push(msg);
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
}): Promise<void> {
  const { rpc, config, snapshot, dividendTokenSet, thresholds, livePriceCache, runCall, outcomes, log } = p;
  let count: bigint;
  try {
    count = await readContract<bigint>(rpc, config.addresses.factory, factoryAbi, "tokenCount", [], snapshot);
  } catch {
    return;
  }
  for (let i = 0n; i < count; i++) {
    let token: Address;
    let info: RawTokenInfo;
    try {
      token = getAddress(await readContract<Address>(rpc, config.addresses.factory, factoryAbi, "tokenAt", [i], snapshot));
      if (dividendTokenSet.has(token.toLowerCase())) continue;
      info = await readContract<RawTokenInfo>(rpc, config.addresses.factory, factoryAbi, "getTokenInfo", [token], snapshot);
    } catch {
      continue;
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
    if (!lp) {
      log(`warn: LP fee estimate unavailable for standard token ${info.symbol} (${token})`);
      continue;
    }
    if (lp.quoteFees <= 0n) continue;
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
    await runCall(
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
  }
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

  // ERC-20 quote treasury fees across all allowed quotes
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
