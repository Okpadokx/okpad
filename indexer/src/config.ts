/**
 * Static configuration for the OKPad X Layer Mainnet (chain 196) event indexer.
 * Addresses mirror indexer/config.yaml and deployments/xlayer-196.json.
 */

export const CHAIN_ID = 196;
export const NETWORK = "xlayer";
/** DirectLaunchFactory deployment block. */
export const START_BLOCK = 79_743_789n;

export const DEFAULT_RPC_URLS = [
  "https://rpc.xlayer.tech",
  "https://xlayerrpc.okx.com",
] as const;

export const CONTRACTS = {
  DirectLaunchFactory: "0x9f86ee6bfb1a2b2f987e50b1278bed04abc6571b",
  FeeRouter: "0x14489bc7ed406bb64c21632fb2a8b0c29c581ef1",
  LpLocker: "0x2b04be3ad0a6fef5fea96f23490d693c3d68529c",
  TaxRouter: "0x67f693f774667ee555c088ed2aa28c46cb969ba5",
  HolderDividendFactory: "0x4631d63bd7ef9bfcc6d51d03807f5cc173c53b74",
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
    startBlock: parseBigInt(env.INDEXER_START_BLOCK, START_BLOCK, "INDEXER_START_BLOCK"),
    rpcUrls,
    chunkSize,
    confirmations: parseBigInt(env.INDEXER_CONFIRMATIONS, DEFAULT_CONFIRMATIONS, "INDEXER_CONFIRMATIONS"),
    statePath: env.INDEXER_STATE_PATH || "data/state.json",
    requestTimeoutMs: parseIntEnv(env.INDEXER_RPC_TIMEOUT_MS, 20_000, "INDEXER_RPC_TIMEOUT_MS"),
    maxRetries: parseIntEnv(env.INDEXER_MAX_RETRIES, 4, "INDEXER_MAX_RETRIES"),
  };
}
