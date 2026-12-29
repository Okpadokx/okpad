/**
 * One keeper run:
 *  1. check chain id, gas price and keeper balance
 *  2. enumerate dividend tokens
 *  3. collect LP fees (LpLocker) and run adapter harvest calls
 *  4. rebuild holders from Transfer logs at the snapshot block
 *  5. compute allocations and payout batches through the adapter
 *  6. simulate (dry-run) or send, within the gas budget
 */
import { formatEther, type Address } from "viem";
import type { DividendAdapter, PlannedCall, RewardAsset } from "./adapters.js";
import type { KeeperConfig } from "./config.js";
import { enumerateDividendTokens, type DividendToken } from "./enumerate.js";
import { GasBudget } from "./gas.js";
import { candidatesFromSeen, excludedSet, holdersFromBalances, scanHolders, verifyBalances } from "./holders.js";
import { collectCall } from "./collect.js";
import type { RpcClient } from "./rpc.js";
import { holderStateFor, loadState, saveState, type KeeperState } from "./state.js";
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

export async function runOnce(deps: RunDeps): Promise<RunReport> {
  const { rpc, config, adapter, executor } = deps;
  const log = deps.log ?? (() => {});
  const warnings: string[] = [];
  const deferred: RunReport["deferred"] = [];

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
  const tokens = adapter.listDividendTokens
    ? await adapter.listDividendTokens({ rpc, config, block: snapshot })
    : await enumerateDividendTokens(rpc, config.addresses, snapshot);
  report.dividendTokens = tokens.length;
  log(`found ${tokens.length} dividend token(s) at block ${snapshot}`);

  const runCall = async (call: PlannedCall, tr: TokenReport): Promise<TxOutcome | null> => {
    let estimate: bigint;
    try {
      estimate = await executor.simulate({ to: call.to, data: call.data, label: call.label });
    } catch {
      // Let execute classify the failure (benign skip vs failure).
      const outcome = await executor.execute({ to: call.to, data: call.data, label: call.label }, call.benignReverts);
      tr.outcomes.push(outcome);
      return outcome;
    }
    const limit = (estimate * config.gasLimitBufferBps + 9_999n) / 10_000n;
    const reason = budget.check(limit);
    if (reason) {
      deferred.push({ label: call.label, reason });
      return null;
    }
    budget.reserve(limit);
    const outcome = await executor.execute({ to: call.to, data: call.data, label: call.label }, call.benignReverts);
    if (outcome.status === "skipped" || outcome.status === "failed") budget.reserve(-limit);
    tr.outcomes.push(outcome);
    return outcome;
  };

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
        const outcome = await runCall(call, tr);
        if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
          tr.notes.push("round close step " + outcome.status + "; continuing to payouts of already closed rounds");
        }
      }
    } else {
      await runCall(collectCall(config.addresses.lpLocker, t), tr);
      for (const call of await adapter.harvestCalls(actx, t)) {
        await runCall(call, tr);
      }
    }

    if (!adapter.paysHolders) {
      tr.notes.push("adapter does not pay holders; skipping holder scan");
      continue;
    }

    // 4. holders
    const hs = holderStateFor(state, t.token);
    const scan = await scanHolders({
      rpc,
      token: t.token,
      startBlock: config.startBlock,
      toBlock: snapshot,
      chunkSize: config.chunkSize,
      state: hs,
    });
    state.holders[t.token.toLowerCase()] = scan.state;
    tr.rescanned = scan.rescanned;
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

    // 5. payouts
    const ctx = { rpc, config, block: snapshot };
    for (const asset of await adapter.rewardAssets(ctx, t)) {
      const available = await adapter.availableRewards(ctx, t, asset);
      tr.rewards.push({ asset, available: available.toString() });
      const plan = await adapter.planPayouts(ctx, t, asset, holders, available);
      tr.notes.push(...plan.notes);
      for (const call of plan.calls) {
        const outcome = await runCall(call, tr);
        if (outcome && (outcome.status === "failed" || outcome.status === "reverted" || outcome.status === "pending")) {
          tr.notes.push(`stopped further ${asset} payout batches after ${outcome.status}: ${call.label}`);
          break;
        }
      }
    }
  }

  state.runs += 1;
  state.lastRunAt = new Date().toISOString();
  if (deps.persistState !== false) saveState(config.statePath, state);
  report.gasUsed = budget.used.toString();
  return report;
}
