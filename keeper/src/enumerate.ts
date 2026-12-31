/**
 * Enumerate launch tokens that pay holder dividends.
 *
 * A token is a dividend token when its feeRecipient is the dividend pool clone
 * registered for it (HolderDividendFactory.poolOf(token)), or, when the clone is
 * not deployed yet, the deterministic prediction (predictPool(token)).
 *
 * Enumeration uses the factory's on-chain list (tokenCount/tokenAt), so it does
 * not depend on log history. PoolDeployed logs are read as a cross-check.
 */
import { getAddress, type Address } from "viem";
import { dividendFactoryAbi, factoryAbi } from "./abis.js";
import { readContract } from "./chain.js";
import type { KeeperAddresses } from "./config.js";
import type { RpcClient } from "./rpc.js";

export interface DividendToken {
  token: Address;
  /** Distributor contract that receives the 70% creator share (the dividend pool). */
  distributor: Address;
  /** Quote asset of the launch pool (WOKB for native OKB launches). */
  quote: Address;
  /** Uniswap V3 pool holding the locked liquidity. */
  pool: Address;
  creator: Address;
  positionId: bigint;
  /** True when the distributor clone is deployed (poolOf != 0). */
  distributorDeployed: boolean;
  symbol: string;
}

export interface EnumerateOptions {
  /** Extra predicate supplied by an adapter (e.g. a new registry). */
  isDividendToken?: (token: Address, feeRecipient: Address) => Promise<boolean>;
  concurrency?: number;
}

/** Runs fn for every item, a few at a time, and keeps the order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const concurrency = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function listLaunchTokens(rpc: RpcClient, factory: Address, block: bigint | "latest" = "latest"): Promise<Address[]> {
  const count = await readContract<bigint>(rpc, factory, factoryAbi, "tokenCount", [], block);
  const indexes = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
  return mapLimit(indexes, 8, async (i) => getAddress(await readContract<Address>(rpc, factory, factoryAbi, "tokenAt", [i], block)));
}

export async function enumerateDividendTokens(
  rpc: RpcClient,
  addresses: KeeperAddresses,
  block: bigint | "latest" = "latest",
  options: EnumerateOptions = {},
): Promise<DividendToken[]> {
  const tokens = await listLaunchTokens(rpc, addresses.factory, block);
  const results = await mapLimit(tokens, options.concurrency ?? 6, async (token): Promise<DividendToken | null> => {
    const info = await readContract<{
      creator: Address;
      feeRecipient: Address;
      pool: Address;
      positionId: bigint;
      quote: Address;
      symbol: string;
    }>(rpc, addresses.factory, factoryAbi, "getTokenInfo", [token], block);
    const feeRecipient = getAddress(info.feeRecipient);
    const poolOf = getAddress(await readContract<Address>(rpc, addresses.dividendFactory, dividendFactoryAbi, "poolOf", [token], block));
    let distributor: Address | null = null;
    let deployed = false;
    if (poolOf !== "0x0000000000000000000000000000000000000000" && poolOf === feeRecipient) {
      distributor = poolOf;
      deployed = true;
    } else {
      const predicted = getAddress(
        await readContract<Address>(rpc, addresses.dividendFactory, dividendFactoryAbi, "predictPool", [token], block),
      );
      if (predicted === feeRecipient) distributor = predicted;
    }
    if (!distributor && options.isDividendToken && (await options.isDividendToken(token, feeRecipient))) {
      distributor = feeRecipient;
      deployed = true;
    }
    if (!distributor) return null;
    return {
      token,
      distributor,
      quote: getAddress(info.quote),
      pool: getAddress(info.pool),
      creator: getAddress(info.creator),
      positionId: info.positionId,
      distributorDeployed: deployed,
      symbol: info.symbol,
    };
  });
  return results.filter((r): r is DividendToken => r !== null);
}
