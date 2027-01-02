/**
 * Pool oracle growth and parked token-fee clearing (review item 3).
 *
 * V1.5 launches request only 32 Uniswap V3 observation slots
 * (DirectLaunchFactory). On X Layer's ~1s blocks a pool that trades in nearly
 * every block then holds < 60s of history, so LpLocker cannot compute its TWAP
 * floor and parks token-side fees in pendingTokenFees.
 *
 * Anyone can raise a pool's observation cardinality, so each run the keeper:
 *  1. calls pool.increaseObservationCardinalityNext(target=300) on every
 *     launch pool whose observationCardinalityNext is below 300 (dividend or
 *     standard, traded or idle). At most
 *     KEEPER_MAX_ORACLE_GROWS_PER_RUN (default 1) growth txs per run, because
 *     growing 32 -> 300 costs ~6M gas and the keeper wallet holds ~0.01 OKB.
 *     Growth runs before fee collection so history can build before fees park.
 *  2. clears pendingTokenFees once the TWAP is available again, using only
 *     calls the contracts allow a non-owner to make:
 *       - dividend tokens: HolderDividendPool.syncRewards(), which collects
 *         through the pool (LpLocker lets only the pool or owner collect a
 *         dividend token);
 *       - standard tokens: LpLocker.collectFeesForToken(token), which is
 *         permissionless and swaps parked fees together with new ones.
 *     swapPendingTokenFees() is not used: for dividend tokens only the pool or
 *     owner may call it, and for standard tokens only the owner, creator or fee
 *     recipient.
 *
 * Hidden internal test tokens (same list as web/lib/config.ts
 * HIDDEN_EXPLORE_TOKENS) are skipped by both steps.
 */
import { getAddress, parseAbi, type Address } from "viem";
import { dividendFactoryAbi, factoryAbi, lpLockerAbi } from "./abis.js";
import { dividendPoolAbi } from "./autoAdapter.js";
import { encodeCall, readContract } from "./chain.js";
import type { KeeperConfig } from "./config.js";
import { listLaunchTokens, mapLimit } from "./enumerate.js";
import type { RpcClient } from "./rpc.js";
import type { TxOutcome } from "./tx.js";
import type { PlannedCall } from "./adapters.js";

export const DEFAULT_POOL_ORACLE_CARDINALITY = 300;
export const DEFAULT_MAX_ORACLE_GROWS_PER_RUN = 1;
/** LpLocker.MIN_TWAP_WINDOW. */
export const MIN_TWAP_WINDOW = 60;
const SYNC_REWARDS_MIN_GAS = 2_000_000n;

/** Internal pre-launch verification tokens hidden from the public site. */
export const HIDDEN_TEST_TOKENS: ReadonlySet<string> = new Set([
  "0x345a50c1178ccc90a9f484f56b153f0651c5b0d0", // V13STD
  "0x76e11840be7d1afa94e8cf9a11f868402e989cab", // V13DIV
  "0x43d04e777669482c51401bf3305a585f4839e4a0", // V14STD
  "0xfaed1318beda95c48cb07b64d9c3bb84dec51777", // V14TSTD
  "0xc79b8adb41873935cf4bd37edef933c6e32b437e", // V14TDIV
  "0x3e548e0dad82fb54a339095b9bc0600cbba0a550", // V14TTAX
  "0xe18e7d6b3f0b981dc5640f6171a7f51915199320", // V12TEST
  "0x3cb07ddfd7356b0bd32341f3d44b5a3a43ef54c8", // V12DIV
  "0xf23b54765beb6cf53ce9d58d7e2a4e3e0eb0d723", // V15USD
  "0x1c3bc7a3557321b1a1b154ac811610e21cb86be1", // V15DIV
  "0x9b3a9c20c583b1f050088fa073cbb634a507badc", // V15TAX
  "0xacdcc4d2c682b4911f46526618006e9444bee007", // TSTA
  "0x9a8bf712ceb556c6c3ac65584fc2cd4d6b85026c", // TSTB
  "0xf87c26940d4586cb428b309cad3889073f04fd57", // TSTC
  "0x312e716655f55c00b38c32d19da0e68dc368c527", // TSTD
  "0x1ed94b541fd8fa7be0b2cd32a9c4c7768e8f5bbe", // TSTE
  "0x2f3707deff5dda67120a92b8c55be04aea97f42a", // TSTF
  "0x8041fa07a8aa5f2d8f45daacf7bad5c31c812f6a", // TSTG
  "0xbcf3d8dbdaa5088778a7b6a80babdece3b34395a", // TSTH
  "0x4d8224ac4d138f11b22c8fce2672e59a1981a924", // V16USD (V1.6 live E2E erc20_usdc_quote)
  "0x96ae336a6db2548d24e7855b9ce5ec0546b54a69", // V16DIV (V1.6 live E2E holder_dividend_auto_okb)
  "0xd365f16cc68c2c877399b7efaf37bcc92a887e75", // V16TAX (V1.6 live E2E taxed_okb)
]);

export function isHiddenTestToken(token: string, extra: readonly string[] = []): boolean {
  const k = token.trim().toLowerCase();
  return HIDDEN_TEST_TOKENS.has(k) || extra.some((a) => a.trim().toLowerCase() === k);
}

export const poolOracleAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function observations(uint256 index) view returns (uint32 blockTimestamp, int56 tickCumulative, uint160 secondsPerLiquidityCumulativeX128, bool initialized)",
  "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
  "function increaseObservationCardinalityNext(uint16 observationCardinalityNext)",
  "function feeGrowthGlobal0X128() view returns (uint256)",
  "function feeGrowthGlobal1X128() view returns (uint256)",
]);

export interface LaunchPool {
  token: Address;
  symbol: string;
  pool: Address;
  dividend: boolean;
  distributor: Address | null;
}

/** Reads at the same time. One after another, a few thousand launches would use up the whole run. */
export const READS_AT_ONCE = 8;

type RunCall = (call: PlannedCall, outcomes: TxOutcome[]) => Promise<TxOutcome | null>;

export async function listLaunchPools(
  rpc: RpcClient,
  config: KeeperConfig,
  block: bigint,
): Promise<LaunchPool[]> {
  const tokens = await listLaunchTokens(rpc, config.addresses.factory, block);
  const pools = await mapLimit(tokens, READS_AT_ONCE, async (token): Promise<LaunchPool | null> => {
    try {
      const info = await readContract<{ symbol: string; pool: Address; feeRecipient: Address }>(
        rpc,
        config.addresses.factory,
        factoryAbi,
        "getTokenInfo",
        [token],
        block,
      );
      let dividend = false;
      let distributor: Address | null = null;
      try {
        const poolOf = getAddress(
          await readContract<Address>(rpc, config.addresses.dividendFactory, dividendFactoryAbi, "poolOf", [token], block),
        );
        if (poolOf !== "0x0000000000000000000000000000000000000000" && poolOf === getAddress(info.feeRecipient)) {
          dividend = true;
          distributor = poolOf;
        }
      } catch {
        // Treat as standard when the dividend registry cannot be read.
      }
      return { token, symbol: info.symbol, pool: getAddress(info.pool), dividend, distributor };
    } catch {
      return null; // Skip unreadable tokens.
    }
  });
  return pools.filter((p) => p !== null);
}

async function blockTimestamp(rpc: RpcClient, block: bigint): Promise<bigint> {
  const b = await rpc.request<{ timestamp: string } | null>("eth_getBlockByNumber", ["0x" + block.toString(16), false]);
  return b ? BigInt(b.timestamp) : BigInt(Math.floor(Date.now() / 1000));
}

/** Mirrors LpLocker._twapMinQuoteOut availability: >= MIN_TWAP_WINDOW of history and observe() succeeds. */
export async function twapAvailable(rpc: RpcClient, pool: Address, block: bigint): Promise<boolean> {
  try {
    const slot0 = await readContract<readonly [bigint, number, number, number, number, number, boolean]>(
      rpc, pool, poolOracleAbi, "slot0", [], block,
    );
    const obsIndex = Number(slot0[2]);
    const card = Number(slot0[3]);
    if (card === 0) return false;
    const oldestIndex = (obsIndex + 1) % card;
    let obs = await readContract<readonly [number, bigint, bigint, boolean]>(rpc, pool, poolOracleAbi, "observations", [BigInt(oldestIndex)], block);
    if (!obs[3]) {
      obs = await readContract<readonly [number, bigint, bigint, boolean]>(rpc, pool, poolOracleAbi, "observations", [0n], block);
      if (!obs[3]) return false;
    }
    const now = await blockTimestamp(rpc, block);
    const age = (Number(now & 0xffffffffn) - Number(obs[0])) >>> 0;
    if (age < MIN_TWAP_WINDOW) return false;
    const window = Math.min(age, 300);
    await readContract(rpc, pool, poolOracleAbi, "observe", [[window, 0]], block);
    return true;
  } catch {
    return false;
  }
}

async function hasTraded(rpc: RpcClient, pool: Address, block: bigint | "latest"): Promise<boolean> {
  const [g0, g1] = await Promise.all([
    readContract<bigint>(rpc, pool, poolOracleAbi, "feeGrowthGlobal0X128", [], block).catch(() => 0n),
    readContract<bigint>(rpc, pool, poolOracleAbi, "feeGrowthGlobal1X128", [], block).catch(() => 0n),
  ]);
  return g0 > 0n || g1 > 0n;
}

async function pendingFees(rpc: RpcClient, config: KeeperConfig, token: Address, block: bigint | "latest"): Promise<bigint> {
  return readContract<bigint>(rpc, config.addresses.lpLocker, lpLockerAbi, "pendingTokenFees", [token], block).catch(() => 0n);
}

/** Step 1: grow observation cardinality on every launch pool below the target (hidden test tokens skipped), capped per run. */
export async function growPoolOracles(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  snapshot: bigint;
  pools: LaunchPool[];
  runCall: RunCall;
  outcomes: TxOutcome[];
  log: (m: string) => void;
}): Promise<void> {
  const { rpc, config, snapshot, pools, runCall, outcomes, log } = p;
  const target = config.oracleCardinalityTarget;
  const checked = await mapLimit(pools, READS_AT_ONCE, async (lp): Promise<{ lp: LaunchPool; next: number } | null> => {
    if (isHiddenTestToken(lp.token, config.skipTokens)) return null;
    if (lp.pool === "0x0000000000000000000000000000000000000000") return null;
    try {
      const slot0 = await readContract<readonly [bigint, number, number, number, number, number, boolean]>(
        rpc, lp.pool, poolOracleAbi, "slot0", [], "latest",
      );
      const next = Number(slot0[4]);
      return next >= target ? null : { lp, next };
    } catch (error) {
      log(`oracle check failed for ${lp.symbol} (${lp.token}): ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  });
  const candidates = checked.filter((c) => c !== null);
  // Dividend tokens first, then the other launch pools.
  candidates.sort((a, b) => Number(b.lp.dividend) - Number(a.lp.dividend));
  let sent = 0;
  for (const c of candidates) {
    if (sent >= config.maxOracleGrowsPerRun) {
      log(`oracle growth deferred for ${c.lp.symbol} (${c.lp.token}): per-run cap ${config.maxOracleGrowsPerRun} reached`);
      continue;
    }
    log(`growing pool oracle for ${c.lp.symbol} (${c.lp.token}): cardinalityNext ${c.next} -> ${target}`);
    const out = await runCall(
      {
        kind: "harvest",
        label: `increaseObservationCardinalityNext(${target}) ${c.lp.symbol} (${c.lp.token}) pool ${c.lp.pool}`,
        to: c.lp.pool,
        data: encodeCall(poolOracleAbi, "increaseObservationCardinalityNext", [target]),
        token: c.lp.token,
      },
      outcomes,
    );
    if (out && (out.status === "simulated" || out.status === "confirmed" || out.status === "pending")) sent++;
    else if (out === null) sent++; // deferred by budget/pending: do not pile more growths on this run
  }
}

/** Step 2: clear parked pendingTokenFees where the TWAP is available and a non-owner call can do it. */
export async function clearParkedTokenFees(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  pools: LaunchPool[];
  runCall: RunCall;
  outcomes: TxOutcome[];
  log: (m: string) => void;
  /** Receives a warning for every token whose token-side fees are still parked at the end of the run. */
  warnings?: string[];
}): Promise<void> {
  const { rpc, config, pools, runCall, outcomes, log } = p;
  const warnings = p.warnings ?? [];
  const block = await rpc.blockNumber();
  const waiting = await mapLimit(pools, READS_AT_ONCE, async (lp) => (isHiddenTestToken(lp.token, config.skipTokens) ? 0n : pendingFees(rpc, config, lp.token, block)));
  for (const [index, lp] of pools.entries()) {
    const pending = waiting[index]!;
    if (pending === 0n) continue;
    try {
      if (!(await twapAvailable(rpc, lp.pool, block))) {
        const msg = `parked token fees still parked for ${lp.symbol} (${lp.token}): TWAP not available yet (pending=${pending})`;
        log(msg);
        warnings.push(msg);
        continue;
      }
      let clearOut: TxOutcome | null = null;
      if (lp.dividend && lp.distributor) {
        log(`clearing parked token fees for dividend token ${lp.symbol} (${lp.token}) via syncRewards (pending=${pending})`);
        clearOut = await runCall(
          {
            kind: "harvest",
            label: `syncRewards (clear parked token fees) ${lp.distributor}`,
            to: lp.distributor,
            data: encodeCall(dividendPoolAbi, "syncRewards"),
            token: lp.token,
            minGasLimit: SYNC_REWARDS_MIN_GAS,
            benignReverts: [],
          },
          outcomes,
        );
      } else if (!lp.dividend) {
        log(`clearing parked token fees for standard token ${lp.symbol} (${lp.token}) via collectFeesForToken (pending=${pending})`);
        clearOut = await runCall(
          {
            kind: "collect",
            label: `collectFeesForToken (clear parked token fees) ${lp.symbol} (${lp.token})`,
            to: config.addresses.lpLocker,
            data: encodeCall(lpLockerAbi, "collectFeesForToken", [lp.token]),
            token: lp.token,
            benignReverts: ["NothingToCollect", "UnknownToken"],
          },
          outcomes,
        );
      }
      // A successful simulation does not prove the fees were cleared: LpLocker catches a failed
      // token-fee swap and restores pendingTokenFees without reverting. A dry run changes no
      // state, so pending stays as it was and the warning is kept (clearance unverified).
      // After a live attempt, read pending again and warn unless it is zero.
      const simulated = clearOut?.status === "simulated";
      const after = await pendingFees(rpc, config, lp.token, "latest");
      if (after > 0n) {
        const why =
          clearOut === null
            ? "clearing deferred"
            : simulated
              ? "clearing simulated only, clearance unverified"
              : `clearing ${clearOut.status}`;
        const msg = `parked token fees still parked for ${lp.symbol} (${lp.token}) after clearing attempt (${why}, pending=${after})`;
        log(msg);
        warnings.push(msg);
      }
    } catch (error) {
      log(`parked-fee check failed for ${lp.symbol} (${lp.token}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
