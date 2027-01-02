#!/usr/bin/env node
/**
 * okpad-keeper CLI
 *
 *   okpad-keeper run --once            one dry-run (default)
 *   okpad-keeper run --daemon          dry-run loop every KEEPER_INTERVAL_SECONDS
 *   okpad-keeper run --once --execute  live run (needs OKPAD_KEEPER_PRIVATE_KEY)
 *   okpad-keeper list                  list dividend tokens (read-only)
 *   okpad-keeper holders <token>       list holders rebuilt from Transfer logs (read-only)
 *   okpad-keeper estimate [holders]    gas cost estimate per payout round
 */
import { spawnSync } from "node:child_process";
import { getAddress, formatEther, type Address } from "viem";
import { loadAdapter } from "./adapters.js";
import { loadConfig } from "./config.js";
import { enumerateDividendTokens } from "./enumerate.js";
import { excludedSet, holdersFromBalances, scanHolders, emptyScanState } from "./holders.js";
import { payoutCostWei } from "./gas.js";
import { RpcClient } from "./rpc.js";
import { reportHasFailure, runOnce } from "./runner.js";
import { loadKeeperAccount, TxExecutor } from "./tx.js";
import { Alerter, loadAlertConfig } from "./alerts.js";
import { loadState, saveState } from "./state.js";
import { readFileSync, writeFileSync } from "node:fs";

function usage(): never {
  console.log(
    "usage: okpad-keeper <run [--once|--daemon] [--execute] [--max-duration-seconds N] | health [--max-age-seconds N] | list | holders <token> | estimate [holders]>",
  );
  process.exit(1);
}

function json(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
}

function flagNumber(args: string[], flag: string): number | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  const n = Number(args[idx + 1]);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid ${flag}: ${args[idx + 1]}`);
  return n;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd) usage();
  const execute = args.includes("--execute");
  const config = loadConfig(process.env, { execute });
  const rpc = new RpcClient({
    urls: config.rpcUrls,
    timeoutMs: config.rpcTimeoutMs,
    maxRetries: config.rpcMaxRetries,
    log: (m) => console.error(m),
  });

  if (cmd === "list") {
    const head = await rpc.blockNumber();
    const tokens = await enumerateDividendTokens(rpc, config.addresses, head - config.confirmations);
    console.log(json({ block: (head - config.confirmations).toString(), count: tokens.length, tokens }));
    return;
  }

  if (cmd === "holders") {
    const token = args[1];
    if (!token) usage();
    const t = getAddress(token);
    const head = await rpc.blockNumber();
    const snapshot = head - config.confirmations;
    const tokens = await enumerateDividendTokens(rpc, config.addresses, snapshot);
    const info = tokens.find((x) => x.token.toLowerCase() === t.toLowerCase());
    const scan = await scanHolders({
      rpc,
      token: t,
      startBlock: config.startBlock,
      toBlock: snapshot,
      chunkSize: config.chunkSize,
      state: emptyScanState(),
    });
    const excluded = excludedSet([
      info?.pool,
      info?.distributor,
      config.addresses.lpLocker,
      config.addresses.feeRouter,
      config.addresses.factory,
      config.addresses.dividendFactory,
      config.addresses.taxRouter,
      config.positionManager,
      config.swapRouter,
      ...config.excludedHolders,
    ]);
    const holders = holdersFromBalances(scan.state.balances, excluded);
    console.log(json({ token: t, snapshotBlock: snapshot.toString(), dividendToken: Boolean(info), holders: holders.length, list: holders }));
    return;
  }

  if (cmd === "estimate") {
    const n = Number(args[1] ?? config.batchSize);
    const gasPrice = await rpc.getGasPrice();
    const rows = [10, 50, n, 500, 1000]
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort((a, b) => a - b)
      .map((holders) => {
        const nat = payoutCostWei(holders, config.batchSize, true, gasPrice);
        const erc = payoutCostWei(holders, config.batchSize, false, gasPrice);
        return {
          holders,
          nativeGas: nat.gas.toString(),
          nativeOKB: formatEther(nat.wei),
          erc20Gas: erc.gas.toString(),
          erc20OKB: formatEther(erc.wei),
          txs: nat.txs,
        };
      });
    console.log(json({ gasPriceWei: gasPrice.toString(), batchSize: config.batchSize, rows }));
    return;
  }

  if (cmd === "run") {
    const adapter = loadAdapter(config);
    const account = loadKeeperAccount(config.privateKey);
    if (!config.dryRun && !account) throw new Error("--execute requires OKPAD_KEEPER_PRIVATE_KEY");
    const executor = new TxExecutor({
      rpc,
      chainId: config.chainId,
      dryRun: config.dryRun,
      account,
      simulationSender: (process.env.KEEPER_SIMULATION_SENDER as Address | undefined) ?? account?.address,
      gasLimitBufferBps: config.gasLimitBufferBps,
      txTimeoutMs: config.txTimeoutMs,
      maxAttempts: config.maxTxAttempts,
      log: (m) => console.error(m),
    });
    const daemon = args.includes("--daemon");
    const maxDurationSec =
      flagNumber(args, "--max-duration-seconds") ??
      (process.env.KEEPER_MAX_DAEMON_SECONDS ? Number(process.env.KEEPER_MAX_DAEMON_SECONDS) : undefined);
    const daemonDeadline = maxDurationSec && maxDurationSec > 0 ? Date.now() + maxDurationSec * 1000 : undefined;
    const onTickCmd = process.env.KEEPER_ON_TICK_CMD?.trim();

    let stopping = false;
    let stopReason = "loop finished";
    let consecutiveFailures = 0;
    process.on("SIGINT", () => {
      stopping = true;
      stopReason = "SIGINT";
    });
    process.on("SIGTERM", () => {
      stopping = true;
      stopReason = "SIGTERM";
    });
    let initialAlerts;
    try {
      initialAlerts = loadState(config.statePath, config.chainId, config.addresses.factory).alerts;
    } catch {
      initialAlerts = undefined;
    }
    const alerter = new Alerter(
      loadAlertConfig(process.env, config.statePath),
      (m) => console.error(m),
      undefined,
      undefined,
      initialAlerts,
    );

    do {
      let aborted = false;
      let tickFailed = false;
      let failureReason: string | undefined;
      let lowBalance = false;
      let keeperBalanceWei: string | null = null;
      let parkedWarnings: string[] = [];
      try {
        const report = await runOnce({ rpc, config, adapter, executor, log: (m) => console.error(m) });
        console.log(json(report));
        // Lets deployments.ts give the next deployment what this one left of the shared gas budget.
        if (process.env.KEEPER_GAS_REPORT_PATH) writeFileSync(process.env.KEEPER_GAS_REPORT_PATH, report.gasUsed);
        aborted = Boolean(report.aborted);
        tickFailed = reportHasFailure(report);
        keeperBalanceWei = report.keeperBalanceWei;
        lowBalance =
          report.warnings.some((w) => w.includes("below refill threshold")) ||
          Boolean(report.aborted && /below reserve/.test(report.aborted));
        parkedWarnings = report.warnings.filter((w) => w.includes("still parked"));
        if (tickFailed) failureReason = report.aborted ?? report.errors[0] ?? "all dividend tokens failed";
      } catch (error) {
        failureReason = error instanceof Error ? error.message : String(error);
        console.error(`keeper run failed: ${failureReason}`);
        tickFailed = true;
      }
      await alerter.onTick({
        failed: tickFailed,
        dryRun: config.dryRun,
        keeperBalanceWei,
        lowBalance,
        failureReason,
        parkedWarnings,
      });
      // Dry runs never write alert state, so a dry run cannot clear or change a stored alert.
      if (!config.dryRun) {
        try {
          const persisted = loadState(config.statePath, config.chainId, config.addresses.factory);
          persisted.alerts = alerter.snapshot();
          saveState(config.statePath, persisted);
        } catch (e) {
          console.error("failed to persist alert state: " + (e instanceof Error ? e.message : String(e)));
        }
      }

      if (onTickCmd) {
        const r = spawnSync("bash", ["-lc", onTickCmd], { stdio: "inherit" });
        if (r.status !== 0) {
          console.error(`on-tick hook exited with status ${r.status}`);
        }
      }

      if (tickFailed) {
        consecutiveFailures++;
        if (!daemon || aborted || consecutiveFailures >= config.maxConsecutiveFailures) {
          process.exitCode = 1;
          stopReason = aborted ? "run aborted" : `${consecutiveFailures} consecutive failed run(s)`;
          break;
        }
      } else {
        consecutiveFailures = 0;
      }

      if (daemon && !stopping) {
        if (daemonDeadline !== undefined && Date.now() + config.intervalSeconds * 1000 >= daemonDeadline) {
          console.error("keeper daemon reached max-duration-seconds; exiting cleanly for handoff");
          stopReason = "max-duration-seconds reached";
          break;
        }
        await new Promise((r) => setTimeout(r, config.intervalSeconds * 1000));
      }
    } while (daemon && !stopping);
    if (daemon) await alerter.onStop(stopReason);
    return;
  }

  if (cmd === "health") {
    // Exit 0 when the heartbeat file is newer than --max-age-seconds (default 3 intervals).
    const ac = loadAlertConfig(process.env, config.statePath);
    const maxAge = flagNumber(args, "--max-age-seconds") ?? config.intervalSeconds * 3;
    try {
      const hb = JSON.parse(readFileSync(ac.heartbeatPath, "utf8")) as { at: string; failed: boolean };
      const age = (Date.now() - Date.parse(hb.at)) / 1000;
      console.log(json({ heartbeatAt: hb.at, ageSeconds: Math.round(age), maxAgeSeconds: maxAge, lastTickFailed: hb.failed }));
      if (!(age <= maxAge)) process.exitCode = 1;
    } catch {
      console.error(`no readable heartbeat at ${ac.heartbeatPath}`);
      process.exitCode = 1;
    }
    return;
  }

  usage();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
