/**
 * One keeper run:
 *  1. check chain id, gas price and keeper balance
 *  2. enumerate dividend tokens
 *  3. collect LP fees + close round (syncRewards) or legacy collect + harvest
 *  4. scan PayoutFailed logs and reclaim expired (>90d) failed payouts
 *  5. rebuild holders from Transfer logs at the snapshot block (bounded on cold start)
 *  6. compute allocations and payout batches through the adapter
 *  7. periodically collect LP fees on standard (non-dividend) tokens when worthwhile
 *  8. sweep accrued treasury fees (native OKB + all allowed quotes) via FeeRouter
 */
import { formatEther, getAddress, type Address } from "viem";
import { factoryAbi, feeRouterAbi, lpLockerAbi } from "./abis.js";
import type { DividendAdapter, PlannedCall, RewardAsset } from "./adapters.js";
import { encodeCall, readContract } from "./chain.js";
import { collectCall } from "./collect.js";
import { WOKB, type KeeperConfig } from "./config.js";
import { enumerateDividendTokens, type DividendToken } from "./enumerate.js";
import { GasBudget } from "./gas.js";
import {
  candidatesFromSeen,
  excludedSet,
  holdersFromBalances,
  scanFailedPayoutUsers,
  scanHolders,
  verifyBalances,
} from "./holders.js";
import { estimateUncollectedLpFees } from "./lpfees.js";
import type { RpcClient } from "./rpc.js";
import {
  failedPayoutStateFor,
  holderStateFor,
  loadState,
  saveState,
  type KeeperState,
} from "./state.js";
import {
  loadThresholds,
  resolveThresholdFor,
  type QuoteThreshold,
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
  deferred: { label: string; reason: string }[];
  gasUsed: string;
  warnings: string[];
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

export async function runOnce(deps: RunDeps): Promise<RunReport> {
  const { rpc, config, adapter, executor } = deps;
  const log = deps.log ?? (() => {});
  const warnings: string[] = [];
  const deferred: RunReport["deferred"] = [];
  const standardCollectionOutcomes: TxOutcome[] = [];
  const treasuryOutcomes: TxOutcome[] = [];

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
    deferred,
    gasUsed: "0",
    warnings,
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
  const livePriceCache = new Map<string, QuoteThreshold | null>();

  const runCall = async (call: PlannedCall, targetOutcomes: TxOutcome[]): Promise<TxOutcome | null> => {
    const req = { to: call.to, data: call.data, label: call.label, minGasLimit: call.minGasLimit };
    let estimate: bigint;
    try {
      estimate = await executor.simulate(req);
    } catch {
      // Let execute classify the failure (benign skip vs failure).
      const outcome = await executor.execute(req, call.benignReverts);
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
    targetOutcomes.push(outcome);
    return outcome;
  };

  try {
    const tokens = adapter.listDividendTokens
      ? await adapter.listDividendTokens({ rpc, config, block: snapshot })
      : await enumerateDividendTokens(rpc, config.addresses, snapshot);
    report.dividendTokens = tokens.length;
    log(`found ${tokens.length} dividend token(s) at block ${snapshot}`);

    const dividendTokenSet = new Set(tokens.map((t) => t.token.toLowerCase()));

    for (const t of tokens) {
      const tr: TokenReport = {
        token: t.token,
        symbol: t.symbol,
        distributor: t.distributor,
        holders: 0,
        excludedBalanceHolders: 0,
        balanceMismatches: 0,
        rescanned: false,
        rewards: [],
        notes: [],
        outcomes: [],
      };
      report.tokens.push(tr);

      // 3. collect LP fees + close the round (adapter decides), or legacy collect + harvest
      const actx = { rpc, config, block: snapshot };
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

      // 4. reclaim expired (>90d) failed payouts back to the reward pot
      if (adapter.planReclaims) {
        const fpState = failedPayoutStateFor(state, t.distributor);
        const fpScan = await scanFailedPayoutUsers({
          rpc,
          pool: t.distributor,
          startBlock: config.startBlock,
          toBlock: snapshot,
          chunkSize: config.chunkSize,
          maxBlocksPerRun: config.maxScanBlocksPerRun,
          state: fpState,
        });
        state.failedPayouts![t.distributor.toLowerCase()] = fpScan.state;
        const trackedUsers = Object.keys(fpScan.state.users).map((a) => getAddress(a));
        if (trackedUsers.length > 0) {
          const reclaimPlan = await adapter.planReclaims(actx, t, trackedUsers);
          tr.notes.push(...reclaimPlan.notes);
          for (const cleared of reclaimPlan.clearedUsers) {
            delete fpScan.state.users[cleared.toLowerCase()];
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
        tr.notes.push("adapter does not pay holders; skipping holder scan");
        continue;
      }

      // 5. holders (bounded per run on cold start so checkpoint progress is saved)
      const hs = holderStateFor(state, t.token);
      const scan = await scanHolders({
        rpc,
        token: t.token,
        startBlock: config.startBlock,
        toBlock: snapshot,
        chunkSize: config.chunkSize,
        maxBlocksPerRun: config.maxScanBlocksPerRun,
        state: hs,
      });
      state.holders[t.token.toLowerCase()] = scan.state;
      tr.rescanned = scan.rescanned;
      if (!scan.complete) {
        tr.notes.push(
          `cold-start holder scan in progress (checkpointed at block ${scan.state.lastBlock} / ${snapshot}); payouts deferred until caught up`,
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
        ...adapter.excludedHolders(t),
        ...config.excludedHolders,
      ]);
      const currentHolders = holdersFromBalances(scan.state.balances, excluded);
      const holders =
        adapter.candidateMode === "ever-held"
          ? candidatesFromSeen(scan.state, excluded).map((address) => ({
              address,
              balance: BigInt(scan.state.balances[address.toLowerCase()] ?? "0"),
            }))
          : currentHolders;
      tr.holders = currentHolders.length;
      tr.candidates = holders.length;
      tr.excludedBalanceHolders = Object.values(scan.state.balances).length - holders.length;
      if (config.verifyBalances) {
        const v = await verifyBalances(rpc, t.token, currentHolders, snapshot);
        tr.balanceMismatches = v.mismatches.length;
        if (v.mismatches.length > 0) {
          tr.notes.push(`balance replay mismatch for ${v.mismatches.length} holder(s); payouts skipped for this token`);
          continue;
        }
      }

      // 6. payouts
      const ctx = { rpc, config, block: snapshot };
      for (const asset of await adapter.rewardAssets(ctx, t)) {
        const available = await adapter.availableRewards(ctx, t, asset);
        tr.rewards.push({ asset, available: available.toString() });
        const plan = await adapter.planPayouts(ctx, t, asset, holders, available);
        tr.notes.push(...plan.notes);
        for (const call of plan.calls) {
          const outcome = await runCall(call, tr.outcomes);
          if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
            tr.notes.push(`stopped further ${asset} payout batches after ${outcome.status}: ${call.label}`);
            break;
          }
        }
      }
    }

    // 7. periodically collect LP fees on standard (non-dividend) tokens when worthwhile
    if (config.collectStandardTokens) {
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
    }

    // 8. sweep accrued treasury fees (native OKB + all allowed quotes) via FeeRouter
    if (config.sweepTreasury) {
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
    }

    state.runs += 1;
    state.lastRunAt = new Date().toISOString();
  } finally {
    if (deps.persistState !== false) saveState(config.statePath, state);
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
  livePriceCache: Map<string, QuoteThreshold | null>;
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
    if (!lp || lp.quoteFees <= 0n) continue;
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
  livePriceCache: Map<string, QuoteThreshold | null>;
  runCall: (call: PlannedCall, outcomes: TxOutcome[]) => Promise<TxOutcome | null>;
  outcomes: TxOutcome[];
  log: (m: string) => void;
}): Promise<void> {
  const { rpc, config, snapshot, thresholds, livePriceCache, runCall, outcomes, log } = p;
  const fr = config.addresses.feeRouter;

  // Native OKB treasury fees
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
            benignReverts: ["NothingToClaim", "OnlyTreasury"],
          },
          outcomes,
        );
      }
    }
  } catch {
    // FeeRouter view unavailable on mock or legacy deployment.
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
          benignReverts: ["NothingToClaim", "OnlyTreasury"],
        },
        outcomes,
      );
    } catch {
      // Skip quote if view unavailable.
    }
  }
}
