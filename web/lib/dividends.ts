import { type Address, type PublicClient } from "viem";
import { erc20Abi, holderDividendFactoryAbi, holderDividendPoolAbi, launchpadAbi } from "./abi";
import { HOLDER_DIVIDEND_FACTORY_ADDRESS, LAUNCHPAD_ADDRESS, ZERO_ADDRESS, holderDividendFactoryReady } from "./config";
import type { ChainKey } from "./chains";
import { getPublicClient } from "./rpc";
import type { TokenRow } from "./rpc";

export const DIVIDEND_NATIVE_ASSET = ZERO_ADDRESS;

/** Round view mapped from streamInfo() (see CHANGES.md, 1:31 PM): backward-looking rounds, no streaming.
 * lastRoundAmount = streamTotal (= streamDistributed), roundStart = streamStart,
 * earliestClose = periodFinish (short on-chain anti-gaming minimum, not shown as a fixed interval). */
export type DividendRoundState = {
  lastRoundAmount: bigint;
  roundStart: bigint;
  earliestClose: bigint;
  undistributed: bigint;
  totalReceived: bigint;
  totalClaimed: bigint;
};

export type DividendPoolState = {
  enabled: boolean;
  pool: Address | null;
  deployed: boolean;
  /** Reward asset of the pool: ZERO_ADDRESS for native OKB, otherwise the ERC-20 quote. */
  rewardAsset: Address | null;
  /** Connected wallet's launch-token balance. */
  yourBalance: bigint;
  /** Balance that earns dividends (0 when the wallet is excluded, e.g. a pool or router). */
  eligibleBalance: bigint;
  excluded: boolean;
  /** Pending dividends in the pool's single reward asset. */
  pending: bigint;
  totalEligibleSupply: bigint;
  round: DividendRoundState | null;
  /** Number of closed payout rounds, or null when the pool does not expose roundCount(). */
  roundsPaid: bigint | null;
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
    rewardAsset: null,
    yourBalance: 0n,
    eligibleBalance: 0n,
    excluded: false,
    pending: 0n,
    totalEligibleSupply: 0n,
    round: null,
    roundsPaid: null,
  };
  const resolved = await resolveDividendPool(chainKey, token);
  if (!resolved.enabled || !resolved.pool) return empty;
  if (!resolved.deployed) return { ...empty, enabled: true, pool: resolved.pool, deployed: false };

  const client = getPublicClient(chainKey);
  const pool = resolved.pool;
  const roundsPaidPromise: Promise<bigint | null> = (
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "roundCount" }) as Promise<bigint>
  ).catch(() => null);
  const [roundsPaid, rewardAsset, totalEligibleSupply, streamTuple, yourBalance, eligibleBalance, excluded, pending] = await Promise.all([
    roundsPaidPromise,
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "rewardAsset" }) as Promise<Address>,
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "totalEligibleSupply" }) as Promise<bigint>,
    client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "streamInfo" }) as Promise<
      readonly [Address, bigint, bigint, bigint, number | bigint, number | bigint, bigint, bigint, bigint, bigint]
    >,
    user
      ? (client.readContract({
          address: token.address,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "eligibleBalance",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "isExcluded",
          args: [user],
        }) as Promise<boolean>)
      : Promise.resolve(false),
    user
      ? (client.readContract({
          address: pool,
          abi: holderDividendPoolAbi,
          functionName: "pendingRewards",
          args: [user],
        }) as Promise<bigint>)
      : Promise.resolve(0n),
  ]);

  const [, , lastRoundAmount, , roundStart, earliestClose, undistributed, totalReceived, totalClaimed] = streamTuple;

  return {
    enabled: true,
    pool,
    deployed: true,
    rewardAsset,
    yourBalance,
    eligibleBalance,
    excluded,
    pending,
    totalEligibleSupply,
    roundsPaid,
    round: {
      lastRoundAmount,
      roundStart: BigInt(roundStart),
      earliestClose: BigInt(earliestClose),
      undistributed,
      totalReceived,
      totalClaimed,
    },
  };
}
