/**
 * Keeper configuration, built from deployments/xlayer-196.json, environment
 * variables, and CLI flags.
 *
 * The keeper key is read ONLY from OKPAD_KEEPER_PRIVATE_KEY. The deployer key
 * variable is never read. Dry-run is the default; broadcasting requires the
 * explicit --execute flag (or KEEPER_EXECUTE=true).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress, type Address, type Hex } from "viem";

export const CHAIN_ID = 196;
export const DEFAULT_RPC_URLS = ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"];

/** Fallback V1.6 deployment (deployments/xlayer-196.json). Overridden by deployment file or env vars. */
export const DEFAULT_ADDRESSES = {
  factory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe" as Address,
  lpLocker: "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64" as Address,
  feeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF" as Address,
  dividendFactory: "0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7" as Address,
};
export const DEFAULT_START_BLOCK = 79_879_987n;
export const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
export const DEFAULT_QUOTER_V2 = "0xD1b797D92d87B688193A2B976eFc8D577D204343" as Address;
/** Deployer address. Kept because this wallet deployed the live contracts. */
export const DEPLOYER_ADDRESS = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A" as Address;
/** Current owner of the ownable OKPad contracts. The keeper refuses to run with a key for this address. */
export const OWNER_ADDRESS = "0x448311052223c8B090e9f5d0D5E33881f3AE97af" as Address;

export interface KeeperAddresses {
  factory: Address;
  lpLocker: Address;
  feeRouter: Address;
  dividendFactory: Address;
  taxRouter?: Address;
}

export interface DeploymentDefaults {
  addresses: KeeperAddresses;
  startBlock: bigint;
}

export interface KeeperConfig {
  chainId: number;
  rpcUrls: string[];
  addresses: KeeperAddresses;
  /** CoinBurnerFactory of this deployment, if it has one. */
  coinBurnerFactory?: Address;
  startBlock: bigint;
  confirmations: bigint;
  chunkSize: bigint;
  /** Max blocks scanned per run on cold start so runs stay bounded. */
  maxScanBlocksPerRun: bigint;
  /** Soft wall-clock budget for one runOnce() tick (ms) so scans checkpoint and exit cleanly. */
  runTimeBudgetMs: number;
  /** Warn when keeper balance drops below this refill threshold (wei). */
  lowBalanceWarningWei: bigint;
  /** Optional SwapRouter excluded from holder candidate sets to match HolderDividendPool. */
  swapRouter?: Address;
  /** Max consecutive failed daemon ticks before exiting non-zero. */
  maxConsecutiveFailures: number;
  statePath: string;
  adapter: string;
  adapterConfigPath?: string;
  dryRun: boolean;
  privateKey?: Hex;
  /** Minimum payout per holder, keyed by reward asset (lowercase; "native" for OKB). */
  minPayout: Record<string, bigint>;
  defaultMinPayout: bigint;
  /** Max holders per payout transaction. */
  batchSize: number;
  /** Gas budget for one run (sum of gas limits). */
  runGasBudget: bigint;
  /** Max gas for a single transaction. */
  maxTxGas: bigint;
  /** Multiplier applied to eth_estimateGas, in basis points (12000 = 1.2x). */
  gasLimitBufferBps: bigint;
  /** Skip a run when gas price exceeds this (wei). */
  maxGasPriceWei: bigint;
  /** Optional balance ceiling (wei); null means unlimited (default). Set KEEPER_MAX_BALANCE_WEI > 0 to enforce a cap. */
  maxKeeperBalanceWei: bigint | null;
  /** Keep at least this much OKB on the keeper for future runs. */
  minKeeperBalanceWei: bigint;
  intervalSeconds: number;
  positionManager: Address;
  quoterV2: Address;
  livePriceRefresh: boolean;
  sweepTreasury: boolean;
  collectStandardTokens: boolean;
  runBuybacks: boolean;
  thresholdsPath?: string;
  roundCloseOverrides: Record<string, bigint>;
  thresholdScaleBps: bigint;
  txTimeoutMs: number;
  maxTxAttempts: number;
  rpcTimeoutMs: number;
  rpcMaxRetries: number;
  excludedHolders: Address[];
  verifyBalances: boolean;
  /** Grow pool observation cardinality (review item 3). */
  growPoolOracles: boolean;
  /** Clear parked pendingTokenFees once the TWAP is available. */
  clearParkedFees: boolean;
  /** Target observation cardinality for launch pools. */
  oracleCardinalityTarget: number;
  /** Max oracle-growth transactions per run (each ~6M gas for 32 -> 300). */
  maxOracleGrowsPerRun: number;
  /** Extra token addresses to skip in oracle growth / parked-fee clearing. */
  skipTokens: Address[];
}

function addr(value: string | undefined, fallback: Address, name: string): Address {
  if (!value) return fallback;
  if (!isAddress(value)) throw new Error(`Invalid ${name}: ${value}`);
  return getAddress(value);
}

function big(value: string | undefined, fallback: bigint, name: string): bigint {
  if (value === undefined || value === "") return fallback;
  try {
    const v = BigInt(value);
    if (v < 0n) throw new Error("negative");
    return v;
  } catch {
    throw new Error(`Invalid ${name}: ${value}`);
  }
}

function int(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const v = Number(value);
  if (!Number.isInteger(v) || v <= 0) throw new Error(`Invalid ${name}: ${value}`);
  return v;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes)$/i.test(value);
}

function defaultDeploymentPath(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(here, "..", "..", "deployments", "xlayer-196.json"),
    resolve(here, "..", "..", "..", "deployments", "xlayer-196.json"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function loadDeploymentDefaults(explicitPath?: string): DeploymentDefaults {
  const path = explicitPath?.trim() || defaultDeploymentPath();
  if (!path) {
    return { addresses: { ...DEFAULT_ADDRESSES }, startBlock: DEFAULT_START_BLOCK };
  }
  if (!existsSync(path)) {
    if (explicitPath?.trim()) throw new Error(`Deployment file not found: ${path}`);
    return { addresses: { ...DEFAULT_ADDRESSES }, startBlock: DEFAULT_START_BLOCK };
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    deploymentBlock?: number | string;
    contracts?: {
      DirectLaunchFactory?: string;
      LpLocker?: string;
      FeeRouter?: string;
      HolderDividendFactory?: string;
      TaxRouter?: string;
    };
  };
  const c = parsed.contracts ?? {};
  return {
    addresses: {
      factory: addr(c.DirectLaunchFactory, DEFAULT_ADDRESSES.factory, "deployment.contracts.DirectLaunchFactory"),
      lpLocker: addr(c.LpLocker, DEFAULT_ADDRESSES.lpLocker, "deployment.contracts.LpLocker"),
      feeRouter: addr(c.FeeRouter, DEFAULT_ADDRESSES.feeRouter, "deployment.contracts.FeeRouter"),
      dividendFactory: addr(
        c.HolderDividendFactory,
        DEFAULT_ADDRESSES.dividendFactory,
        "deployment.contracts.HolderDividendFactory",
      ),
      taxRouter: c.TaxRouter && isAddress(c.TaxRouter) ? getAddress(c.TaxRouter) : undefined,
    },
    startBlock:
      parsed.deploymentBlock !== undefined
        ? big(String(parsed.deploymentBlock), DEFAULT_START_BLOCK, "deployment.deploymentBlock")
        : DEFAULT_START_BLOCK,
  };
}

/** Parse "native:1000,0xQuote:5" into a map. */
export function parseMinPayouts(value: string | undefined): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  if (!value) return out;
  for (const part of value.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [k, v] = part.split(":").map((s) => s.trim());
    if (!k || v === undefined) throw new Error(`Invalid KEEPER_MIN_PAYOUT entry: ${part}`);
    const key = k.toLowerCase() === "native" ? "native" : k.toLowerCase();
    if (key !== "native" && !isAddress(key)) throw new Error(`Invalid KEEPER_MIN_PAYOUT asset: ${k}`);
    out[key] = big(v, 0n, "KEEPER_MIN_PAYOUT");
  }
  return out;
}

export interface CliFlags {
  execute?: boolean;
  adapter?: string;
  statePath?: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env, flags: CliFlags = {}): KeeperConfig {
  const rpcEnv = [env.KEEPER_RPC_URLS, env.XLAYER_RPC_URLS].find((v) => v !== undefined && v.trim() !== "");
  const rpcUrls = (rpcEnv ?? DEFAULT_RPC_URLS.join(","))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (rpcUrls.length === 0) throw new Error("At least one RPC URL is required");

  const rawKey = env.OKPAD_KEEPER_PRIVATE_KEY?.trim();
  let privateKey: Hex | undefined;
  if (rawKey) {
    const normalized = rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`;
    if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
      throw new Error("OKPAD_KEEPER_PRIVATE_KEY is not a 32-byte hex private key");
    }
    privateKey = normalized as Hex;
  }

  const execute = flags.execute === true || bool(env.KEEPER_EXECUTE, false);
  const excluded = (env.KEEPER_EXCLUDED_HOLDERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((a) => {
      if (!isAddress(a)) throw new Error(`Invalid KEEPER_EXCLUDED_HOLDERS entry: ${a}`);
      return getAddress(a);
    });

  const deployment = loadDeploymentDefaults(env.KEEPER_DEPLOYMENT_PATH);

  return {
    chainId: CHAIN_ID,
    rpcUrls,
    addresses: {
      factory: addr(env.KEEPER_FACTORY, deployment.addresses.factory, "KEEPER_FACTORY"),
      lpLocker: addr(env.KEEPER_LP_LOCKER, deployment.addresses.lpLocker, "KEEPER_LP_LOCKER"),
      feeRouter: addr(env.KEEPER_FEE_ROUTER, deployment.addresses.feeRouter, "KEEPER_FEE_ROUTER"),
      dividendFactory: addr(env.KEEPER_DIVIDEND_FACTORY, deployment.addresses.dividendFactory, "KEEPER_DIVIDEND_FACTORY"),
      taxRouter: env.KEEPER_TAX_ROUTER
        ? addr(env.KEEPER_TAX_ROUTER, DEFAULT_ADDRESSES.factory, "KEEPER_TAX_ROUTER")
        : deployment.addresses.taxRouter,
    },
    coinBurnerFactory: env.KEEPER_COIN_BURNER_FACTORY ? addr(env.KEEPER_COIN_BURNER_FACTORY, DEFAULT_ADDRESSES.factory, "KEEPER_COIN_BURNER_FACTORY") : undefined,
    startBlock: big(env.KEEPER_START_BLOCK, deployment.startBlock, "KEEPER_START_BLOCK"),
    confirmations: big(env.KEEPER_CONFIRMATIONS, 5n, "KEEPER_CONFIRMATIONS"),
    // X Layer public RPCs enforce a 100-block max range on eth_getLogs (HTTP 400 -32602).
    chunkSize: big(env.KEEPER_CHUNK_SIZE, 100n, "KEEPER_CHUNK_SIZE"),
    maxScanBlocksPerRun: big(env.KEEPER_MAX_SCAN_BLOCKS, 20_000n, "KEEPER_MAX_SCAN_BLOCKS"),
    runTimeBudgetMs: int(env.KEEPER_RUN_TIME_BUDGET_MS, 150_000, "KEEPER_RUN_TIME_BUDGET_MS"),
    lowBalanceWarningWei: big(env.KEEPER_LOW_BALANCE_WARN_WEI, 2_000_000_000_000_000n, "KEEPER_LOW_BALANCE_WARN_WEI"),
    swapRouter: env.KEEPER_SWAP_ROUTER ? addr(env.KEEPER_SWAP_ROUTER, DEFAULT_ADDRESSES.factory, "KEEPER_SWAP_ROUTER") : undefined,
    maxConsecutiveFailures: int(env.KEEPER_MAX_CONSECUTIVE_FAILURES, 3, "KEEPER_MAX_CONSECUTIVE_FAILURES"),
    statePath: flags.statePath ?? env.KEEPER_STATE_PATH ?? "keeper-data/state.json",
    adapter: flags.adapter ?? env.KEEPER_ADAPTER ?? "auto-dividend",
    adapterConfigPath: env.KEEPER_ADAPTER_CONFIG,
    dryRun: !execute,
    privateKey,
    minPayout: parseMinPayouts(env.KEEPER_MIN_PAYOUT),
    defaultMinPayout: big(env.KEEPER_DEFAULT_MIN_PAYOUT, 0n, "KEEPER_DEFAULT_MIN_PAYOUT"),
    batchSize: int(env.KEEPER_BATCH_SIZE, 50, "KEEPER_BATCH_SIZE"),
    runGasBudget: big(env.KEEPER_RUN_GAS_BUDGET, 30_000_000n, "KEEPER_RUN_GAS_BUDGET"),
    maxTxGas: big(env.KEEPER_MAX_TX_GAS, 12_000_000n, "KEEPER_MAX_TX_GAS"),
    gasLimitBufferBps: big(env.KEEPER_GAS_LIMIT_BUFFER_BPS, 12_000n, "KEEPER_GAS_LIMIT_BUFFER_BPS"),
    maxGasPriceWei: big(env.KEEPER_MAX_GAS_PRICE_WEI, 5_000_000_000n, "KEEPER_MAX_GAS_PRICE_WEI"),
    // Optional balance ceiling (unlimited by default) and 0.0005 OKB minimum reserve.
    maxKeeperBalanceWei: (() => {
      const raw = env.KEEPER_MAX_BALANCE_WEI?.trim();
      if (!raw || raw === "0") return null;
      const v = big(raw, 0n, "KEEPER_MAX_BALANCE_WEI");
      return v > 0n ? v : null;
    })(),
    minKeeperBalanceWei: big(env.KEEPER_MIN_BALANCE_WEI, 500_000_000_000_000n, "KEEPER_MIN_BALANCE_WEI"),
    intervalSeconds: int(env.KEEPER_INTERVAL_SECONDS, 180, "KEEPER_INTERVAL_SECONDS"),
    txTimeoutMs: int(env.KEEPER_TX_TIMEOUT_MS, 120_000, "KEEPER_TX_TIMEOUT_MS"),
    maxTxAttempts: int(env.KEEPER_MAX_TX_ATTEMPTS, 3, "KEEPER_MAX_TX_ATTEMPTS"),
    rpcTimeoutMs: int(env.KEEPER_RPC_TIMEOUT_MS, 20_000, "KEEPER_RPC_TIMEOUT_MS"),
    rpcMaxRetries: int(env.KEEPER_RPC_MAX_RETRIES, 5, "KEEPER_RPC_MAX_RETRIES"),
    excludedHolders: excluded,
    positionManager: addr(env.KEEPER_POSITION_MANAGER, "0x315e413A11AB0df498eF83873012430ca36638Ae", "KEEPER_POSITION_MANAGER"),
    quoterV2: addr(env.KEEPER_QUOTER_V2, DEFAULT_QUOTER_V2, "KEEPER_QUOTER_V2"),
    livePriceRefresh: bool(env.KEEPER_LIVE_PRICES, true),
    sweepTreasury: bool(env.KEEPER_SWEEP_TREASURY, true),
    collectStandardTokens: bool(env.KEEPER_COLLECT_STANDARD_TOKENS, true),
    runBuybacks: bool(env.KEEPER_RUN_BUYBACKS, true),
    thresholdsPath: env.KEEPER_THRESHOLDS_PATH,
    roundCloseOverrides: parseMinPayouts(env.KEEPER_ROUND_CLOSE_THRESHOLD),
    thresholdScaleBps: big(env.KEEPER_THRESHOLD_SCALE_BPS, 10_000n, "KEEPER_THRESHOLD_SCALE_BPS"),
    verifyBalances: bool(env.KEEPER_VERIFY_BALANCES, true),
    growPoolOracles: bool(env.KEEPER_GROW_POOL_ORACLES, true),
    clearParkedFees: bool(env.KEEPER_CLEAR_PARKED_FEES, true),
    oracleCardinalityTarget: int(env.KEEPER_ORACLE_CARDINALITY_TARGET, 300, "KEEPER_ORACLE_CARDINALITY_TARGET"),
    maxOracleGrowsPerRun: int(env.KEEPER_MAX_ORACLE_GROWS_PER_RUN, 1, "KEEPER_MAX_ORACLE_GROWS_PER_RUN"),
    skipTokens: (env.KEEPER_SKIP_TOKENS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((a) => {
        if (!isAddress(a)) throw new Error(`Invalid KEEPER_SKIP_TOKENS entry: ${a}`);
        return getAddress(a);
      }),
  };
}
