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
import { getAddress, formatEther, type Address } from "viem";
import { loadAdapter } from "./adapters.js";
import { loadConfig } from "./config.js";
import { enumerateDividendTokens } from "./enumerate.js";
import { excludedSet, holdersFromBalances, scanHolders, emptyScanState } from "./holders.js";
import { payoutCostWei } from "./gas.js";
import { RpcClient } from "./rpc.js";
import { runOnce } from "./runner.js";
import { loadKeeperAccount, TxExecutor } from "./tx.js";

function usage(): never {
  console.log("usage: okpad-keeper <run [--once|--daemon] [--execute] | list | holders <token> | estimate [holders]>");
  process.exit(1);
}

function json(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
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
    const scan = await scanHolders({ rpc, token: t, startBlock: config.startBlock, toBlock: snapshot, chunkSize: config.chunkSize, state: emptyScanState() });
    const excluded = excludedSet([
      info?.pool,
      info?.distributor,
      config.addresses.lpLocker,
      config.addresses.feeRouter,
      config.addresses.factory,
      config.addresses.dividendFactory,
      ...config.excludedHolders,
    ]);
    const holders = holdersFromBalances(scan.state.balances, excluded);
    console.log(json({ token: t, snapshotBlock: snapshot.toString(), dividendToken: Boolean(info), holders: holders.length, list: holders }));
    return;
  }

  if (cmd === "estimate") {
    const n = Number(args[1] ?? 100);
    const gasPrice = await rpc.getGasPrice();
    const rows = [10, 50, n, 500, 1000].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).map((holders) => {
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
    let stopping = false;
    process.on("SIGINT", () => (stopping = true));
    process.on("SIGTERM", () => (stopping = true));
    do {
      try {
        const report = await runOnce({ rpc, config, adapter, executor, log: (m) => console.error(m) });
        console.log(json(report));
      } catch (error) {
        console.error(`keeper run failed: ${error instanceof Error ? error.message : String(error)}`);
        if (!daemon) process.exitCode = 1;
      }
      if (daemon && !stopping) await new Promise((r) => setTimeout(r, config.intervalSeconds * 1000));
    } while (daemon && !stopping);
    return;
  }

  usage();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
