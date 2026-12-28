import { type Address, type PublicClient } from "viem";
import { holderDividendFactoryAbi, holderDividendPoolAbi, launchpadAbi } from "./abi";
import { HOLDER_DIVIDEND_FACTORY_ADDRESS, LAUNCHPAD_ADDRESS, ZERO_ADDRESS, holderDividendFactoryReady } from "./config";
import type { ChainKey } from "./chains";
import { getPublicClient } from "./rpc";
import type { TokenRow } from "./rpc";

export const DIVIDEND_NATIVE_ASSET = ZERO_ADDRESS;

export type DividendPoolState = {
  enabled: boolean;
  pool: Address | null;
  deployed: boolean;
  totalStaked: bigint;
  yourStaked: bigint;
  pendingOkb: bigint;
  pendingQuote: bigint;
  accountedOkb: bigint;
  accountedQuote: bigint;
};

function sameAddress(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export async function predictLaunchDividendPool(
  chainKey: ChainKey,
  creator: Address,
  name: string,
  symbol: string,
  salt: `0x${string}`,
): Promise<{ token: Address; pool: Address } | null> {
  if (!holderDividendFactoryReady() || !name || !symbol) return null;
  const client = getPublicClient(chainKey);
  const token = (await client.readContract({
    address: LAUNCHPAD_ADDRESS as Address,
    abi: launchpadAbi,
    functionName: "predictToken",
    args: [creator, name, symbol, salt],
  })) as Address;
  const pool = (await client.readContract({
    address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
    abi: holderDividendFactoryAbi,
    functionName: "predictPool",
    args: [token],
  })) as Address;
  return { token, pool };
}

async function poolLaunchToken(client: PublicClient, pool: Address): Promise<Address | null> {
  try {
    return (await client.readContract({
      address: pool,
      abi: holderDividendPoolAbi,
      functionName: "launchToken",
    })) as Address;
  } catch {
    return null;
  }
}

export async function resolveDividendPool(
  chainKey: ChainKey,
  token: Pick<TokenRow, "address" | "feeRecipient">,
): Promise<{ enabled: boolean; pool: Address | null; deployed: boolean }> {
  const client = getPublicClient(chainKey);
  let predicted: Address | null = null;
  let mapped: Address | null = null;
  if (holderDividendFactoryReady()) {
    try {
      mapped = (await client.readContract({
        address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token.address],
      })) as Address;
    } catch {
      mapped = null;
    }
    try {
      predicted = (await client.readContract({
        address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token.address],
      })) as Address;
    } catch {
      predicted = null;
    }
  }

  const feeRecipient = token.feeRecipient;
  const matchesFactory =
    (mapped && mapped !== ZERO_ADDRESS && sameAddress(feeRecipient, mapped)) ||
    (predicted && sameAddress(feeRecipient, predicted));
  let matchesPool = false;
  if (!matchesFactory) {
    const code = await client.getBytecode({ address: feeRecipient });
    if (code && code !== "0x") {
      const launchToken = await poolLaunchToken(client, feeRecipient);
      matchesPool = sameAddress(launchToken, token.address);
    }
  }
  if (!matchesFactory && !matchesPool) return { enabled: false, pool: null, deployed: false };

  const pool = (mapped && mapped !== ZERO_ADDRESS ? mapped : predicted || feeRecipient) as Address;
  const code = await client.getBytecode({ address: pool });
  return { enabled: true, pool, deployed: Boolean(code && code !== "0x") };
}

export async function readDividendState(
  chainKey: ChainKey,
  token: Pick<TokenRow, "address" | "feeRecipient" | "quote" | "quoteSymbol">,
  user?: Address | null,
): Promise<DividendPoolState> {
  const empty: DividendPoolState = {
    enabled: false,
    pool: null,
    deployed: false,
    totalStaked: 0n,
    yourStaked: 0n,
    pendingOkb: 0n,
    pendingQuote: 0n,
    accountedOkb: 0n,
    accountedQuote: 0n,
  };
  const resolved = await resolveDividendPool(chainKey, token);
  if (!resolved.enabled || !resolved.pool) return empty;
  if (!resolved.deployed) return { ...empty, enabled: true, pool: resolved.pool, deployed: false };

  const client = getPublicClient(chainKey);
  const account = user ?? ZERO_ADDRESS;
  const quoteAsset = token.quote;
  const quoteIsNative =
    !quoteAsset ||
    quoteAsset.toLowerCase() === ZERO_ADDRESS.toLowerCase() ||
    token.quoteSymbol === "OKB" ||
    quoteAsset.toLowerCase() === "0xe538905cf8410324e03a5a23c1c177a474d59b2b";

  const [totalStaked, yourStaked, pendingOkb, accountedOkb, pendingQuote, accountedQuote] = await Promise.all([
    client.readContract({ address: resolved.pool, abi: holderDividendPoolAbi, functionName: "totalStaked" }) as Promise<bigint>,
    user
      ? (client.readContract({
          address: resolved.pool,
          abi: holderDividendPoolAbi,
          functionName: "stakedBalance",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    client.readContract({
      address: resolved.pool,
      abi: holderDividendPoolAbi,
      functionName: "previewPendingRewards",
      args: [account, DIVIDEND_NATIVE_ASSET],
    }) as Promise<bigint>,
    client.readContract({
      address: resolved.pool,
      abi: holderDividendPoolAbi,
      functionName: "pendingRewards",
      args: [account],
    }) as Promise<bigint>,
    quoteIsNative
      ? Promise.resolve(0n)
      : (client.readContract({
          address: resolved.pool,
          abi: holderDividendPoolAbi,
          functionName: "previewPendingRewards",
          args: [account, quoteAsset],
        }) as Promise<bigint>),
    quoteIsNative
      ? Promise.resolve(0n)
      : (client.readContract({
          address: resolved.pool,
          abi: holderDividendPoolAbi,
          functionName: "pendingRewardsToken",
          args: [account, quoteAsset],
        }) as Promise<bigint>),
  ]);

  return {
    enabled: true,
    pool: resolved.pool,
    deployed: true,
    totalStaked,
    yourStaked,
    pendingOkb,
    pendingQuote,
    accountedOkb,
    accountedQuote,
  };
}
