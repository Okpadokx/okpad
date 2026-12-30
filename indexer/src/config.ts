import { effectiveStartBlock } from "./suites.js";
/**
 * Static configuration for the OKPad X Layer Mainnet (chain 196) event indexer.
 * Addresses mirror indexer/config.yaml and deployments/xlayer-196.json.
 */

export const CHAIN_ID = 196;
export const NETWORK = "xlayer";
/** DirectLaunchFactory deployment block. */
export const START_BLOCK = 79_809_137n;

export const DEFAULT_RPC_URLS = [
  "https://rpc.xlayer.tech",
  "https://xlayerrpc.okx.com",
] as const;

export const CONTRACTS = {
  DirectLaunchFactory: "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529",
  FeeRouter: "0x029e47a8358a689a7935a9c4ad0ecf54a5b0076a",
  LpLocker: "0x07fb4ce7d8c3cc34c3b048d4122e86a173f8d060",
  TaxRouter: "0xa4e37db99444dda262e6f3ceb5a075b3ac1bd621",
  HolderDividendFactory: "0x874383527c3d2a4284f0cec661631b8ef2452661",
} as const;

export type ContractName = keyof typeof CONTRACTS;

export const CONTRACT_BY_ADDRESS: ReadonlyMap<string, ContractName> = new Map(
  (Object.entries(CONTRACTS) as [ContractName, string][]).map(([name, address]) => [
    address.toLowerCase(),
    name,
  ]),
);

/** Wrapped OKB, the default quote asset for OKB-paired launches. */
export const WOKB = "0xe538905cf8410324e03a5a23c1c177a474d59b2b";

/**
 * Public X Layer RPC endpoints reject eth_getLogs ranges above 100 blocks
 * ("block range greater than 100 max"), so the scanner starts at 100 and
 * adapts downward when an endpoint reports a smaller limit.
 */
export const DEFAULT_CHUNK_SIZE = 100n;
export const MIN_CHUNK_SIZE = 1n;
/** Blocks to stay behind the chain head, to avoid indexing blocks that may still reorg. */
export const DEFAULT_CONFIRMATIONS = 2n;

export interface IndexerConfig {
  chainId: number;
  startBlock: bigint;
  rpcUrls: string[];
  chunkSize: bigint;
  confirmations: bigint;
  statePath: string;
  requestTimeoutMs: number;
  maxRetries: number;
}

function parseBigInt(value: string | undefined, fallback: bigint, name: string): bigint {
  if (value === undefined || value === "") return fallback;
  try {
    const parsed = BigInt(value);
    if (parsed < 0n) throw new Error("negative");
    return parsed;
  } catch {
    throw new Error(`Invalid ${name}: ${value}`);
  }
}

function parseIntEnv(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`Invalid ${name}: ${value}`);
  return parsed;
}

/** Build config from environment variables, falling back to mainnet defaults. */
export function loadConfig(env: Record<string, string | undefined> = process.env): IndexerConfig {
  const rpcUrls = env.XLAYER_RPC_URLS
    ? env.XLAYER_RPC_URLS.split(",").map((s) => s.trim()).filter(Boolean)
    : [...DEFAULT_RPC_URLS];
  if (rpcUrls.length === 0) throw new Error("At least one RPC URL is required");
  const chunkSize = parseBigInt(env.INDEXER_CHUNK_SIZE, DEFAULT_CHUNK_SIZE, "INDEXER_CHUNK_SIZE");
  if (chunkSize < MIN_CHUNK_SIZE) throw new Error("INDEXER_CHUNK_SIZE must be >= 1");
  return {
    chainId: CHAIN_ID,
    // Without an explicit start block, begin at the earliest known suite so launches on an earlier
    // suite are still indexed after the current suite changes.
    startBlock:
      env.INDEXER_START_BLOCK === undefined || env.INDEXER_START_BLOCK === ""
        ? effectiveStartBlock(START_BLOCK)
        : parseBigInt(env.INDEXER_START_BLOCK, START_BLOCK, "INDEXER_START_BLOCK"),
    rpcUrls,
    chunkSize,
    confirmations: parseBigInt(env.INDEXER_CONFIRMATIONS, DEFAULT_CONFIRMATIONS, "INDEXER_CONFIRMATIONS"),
    statePath: env.INDEXER_STATE_PATH || "data/state.json",
    requestTimeoutMs: parseIntEnv(env.INDEXER_RPC_TIMEOUT_MS, 20_000, "INDEXER_RPC_TIMEOUT_MS"),
    maxRetries: parseIntEnv(env.INDEXER_MAX_RETRIES, 4, "INDEXER_MAX_RETRIES"),
  };
}
