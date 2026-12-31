/** Chain reads for the Earn page: fees still in the pools, and holder dividends one wallet can claim. */
import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type WalletClient } from "viem";
import { erc20Abi, holderDividendFactoryAbi, holderDividendPoolAbi, lpLockerAbi, nonfungiblePositionManagerAbi } from "./abi";
import { viemChainFor, type ChainKey } from "./chains";
import { NONFUNGIBLE_POSITION_MANAGER_ADDRESS, ZERO_ADDRESS } from "./config";
import { creatorShareOf } from "./earnings";
import { bufferedContractGas } from "./gasBuffer";
import { payoutPoolOf } from "./holderPools";
import { preflightContract } from "./preflight";
import { quoteByAddress } from "./quotes";
import { waitForSuccessfulReceipt } from "./receipts";
import { getPublicClient, mapWithConcurrency, multicall, readLaunchedToken, type TokenRow } from "./rpc";
import { ALL_SUITES, findSuite } from "./suites";
import { guarded } from "./txGuard";

const MAX_UINT128 = (1n << 128n) - 1n;

type Call = { target: Address; abi: Abi; functionName: string; args?: readonly unknown[] };

/** One result per call. Null marks a call that failed, so it is never shown as zero. */
async function readAll(chainKey: ChainKey, calls: readonly Call[]): Promise<unknown[]> {
  const rows = await multicall(
    getPublicClient(chainKey),
    calls.map((c) => ({ target: c.target, callData: encodeFunctionData({ abi: c.abi, functionName: c.functionName, args: c.args }) })),
  );
  return calls.map((c, i) => {
    const row = rows[i];
    if (!row?.success || !row.returnData || row.returnData === "0x") return null;
    try {
      return decodeFunctionResult({ abi: c.abi, functionName: c.functionName, data: row.returnData });
    } catch {
      return null;
    }
  });
}

export type PoolFees = {
  /** Creator's part of the fees in the pair asset. */
  quote: bigint;
  /** Creator's part of the fees in the launched token. Sold for the pair asset when collected. */
  tokens: bigint;
};

/** Fees traders have paid that were not collected yet, by lower-case token address. Null when a pool could not be read. */
export async function readUncollectedFees(chainKey: ChainKey, tokens: readonly TokenRow[]): Promise<Map<string, PoolFees | null>> {
  const client = getPublicClient(chainKey);
  const parked = await readAll(
    chainKey,
    tokens.map((t) => ({ target: findSuite(t.factory)?.lpLocker ?? ZERO_ADDRESS, abi: lpLockerAbi as Abi, functionName: "pendingTokenFees", args: [t.address] })),
  ).catch(() => []);
  const rows = await mapWithConcurrency(tokens.map((token, i) => ({ token, parked: parked[i] })), 4, async (item) => {
    const locker = findSuite(item.token.factory)?.lpLocker;
    if (!locker || !(item.token.positionId > 0n)) return null;
    try {
      // A read-only call: nothing is collected.
      const { result } = await client.simulateContract({
        account: locker,
        address: NONFUNGIBLE_POSITION_MANAGER_ADDRESS as Address,
        abi: nonfungiblePositionManagerAbi,
        functionName: "collect",
        args: [{ tokenId: item.token.positionId, recipient: locker, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }],
      });
      const [token, quote] = item.token.tokenIsToken0 ? [result[0], result[1]] : [result[1], result[0]];
      const waiting = typeof item.parked === "bigint" ? item.parked : 0n;
      return { quote: creatorShareOf(quote), tokens: creatorShareOf(token + waiting) };
    } catch {
      return null;
    }
  });
  return new Map(tokens.map((t, i) => [t.address.toLowerCase(), rows[i] ?? null]));
}

export type DividendRow = {
  token: TokenRow;
  pool: Address;
  symbol: string;
  decimals: number;
  /** What the wallet can claim now. pendingRewards() already includes payouts that could not be delivered. */
  amount: bigint;
  balance: bigint;
};

export type DividendRead = {
  /** Tokens whose fees go to holders and that this wallet holds or can still claim from. */
  rows: DividendRow[];
  /** Lower-case addresses of every token that pays its holders. */
  paying: Set<string>;
  failed: boolean;
};

type Payer = { token: TokenRow; pool: Address };

/** Most payout pools read past the ones in the token list. More than this and the answer says it is incomplete. */
const MAX_EXTRA_POOLS = 5_000;

/**
 * Coins that pay holders but are not in the token list, which can be shortened or leave coins out. Each factory counts
 * its own payout pools, so this costs one read per set of contracts while nothing is missing. Only coins that owe this
 * wallet something are returned.
 */
async function readUnlistedPayers(chainKey: ChainKey, listed: readonly Payer[], account: Address): Promise<{ payers: Payer[]; failed: boolean }> {
  const factories = ALL_SUITES.map((suite) => suite.dividendFactory);
  const counts = await readAll(chainKey, factories.map((target) => ({ target, abi: holderDividendFactoryAbi as Abi, functionName: "poolCount" })));
  const have = new Set(listed.map((row) => row.pool.toLowerCase()));
  let failed = false;
  const at: Call[] = [];
  factories.forEach((target, i) => {
    const count = counts[i];
    if (typeof count !== "bigint") {
      failed = true;
      return;
    }
    const here = listed.filter((row) => findSuite(row.token.factory)?.dividendFactory.toLowerCase() === target.toLowerCase()).length;
    if (count <= BigInt(here)) return;
    if (count > BigInt(MAX_EXTRA_POOLS)) failed = true;
    for (let n = count - 1n; n >= 0n && count - n <= BigInt(MAX_EXTRA_POOLS); n -= 1n) at.push({ target, abi: holderDividendFactoryAbi as Abi, functionName: "poolAt", args: [n] });
  });
  const found = await readAll(chainKey, at);
  if (found.some((pool) => typeof pool !== "string")) failed = true;
  const pools = (found.filter((pool) => typeof pool === "string") as Address[]).filter((pool) => !have.has(pool.toLowerCase()));
  const owed = await readAll(chainKey, pools.map((target) => ({ target, abi: holderDividendPoolAbi as Abi, functionName: "pendingRewards", args: [account] })));
  if (owed.some((amount) => typeof amount !== "bigint")) failed = true;
  const owing = pools.filter((_, i) => typeof owed[i] === "bigint" && (owed[i] as bigint) > 0n);
  const coins = await readAll(chainKey, owing.map((target) => ({ target, abi: holderDividendPoolAbi as Abi, functionName: "launchToken" })));
  const rows = await mapWithConcurrency(coins, 4, async (coin) => (typeof coin === "string" ? readLaunchedToken(chainKey, coin as Address).catch(() => null) : null));
  const payers = rows.flatMap((token, i) => (token ? [{ token, pool: owing[i]! }] : []));
  return { payers, failed: failed || payers.length < owing.length };
}

export async function readWalletDividends(chainKey: ChainKey, tokens: readonly TokenRow[], account: Address): Promise<DividendRead> {
  const listed = tokens.flatMap((token): Payer[] => {
    const pool = payoutPoolOf(token);
    return pool ? [{ token, pool }] : [];
  });
  const extra = await readUnlistedPayers(chainKey, listed, account).catch(() => ({ payers: [] as Payer[], failed: true }));
  const pools = [...listed, ...extra.payers];
  const FIELDS = 3;
  const values = await readAll(
    chainKey,
    pools.flatMap(({ token, pool }): Call[] => [
      { target: pool, abi: holderDividendPoolAbi as Abi, functionName: "pendingRewards", args: [account] },
      { target: pool, abi: holderDividendPoolAbi as Abi, functionName: "rewardAsset" },
      { target: token.address, abi: erc20Abi as Abi, functionName: "balanceOf", args: [account] },
    ]),
  );
  let failed = extra.failed;
  const rows: DividendRow[] = [];
  pools.forEach(({ token, pool }, i) => {
    const [amount, asset, balance] = values.slice(i * FIELDS, i * FIELDS + FIELDS);
    if (typeof amount !== "bigint" || typeof asset !== "string" || typeof balance !== "bigint") {
      failed = true;
      return;
    }
    if (amount === 0n && balance === 0n) return;
    const native = asset.toLowerCase() === ZERO_ADDRESS;
    const quote = native ? undefined : (quoteByAddress(asset) ?? quoteByAddress(token.quote));
    rows.push({
      token,
      pool,
      symbol: native ? "OKB" : (quote?.symbol ?? token.quoteSymbol),
      decimals: native ? 18 : (quote?.decimals ?? token.quoteDecimals),
      amount,
      balance,
    });
  });
  rows.sort((a, b) => Number(b.amount > 0n) - Number(a.amount > 0n));
  return { rows, paying: new Set(pools.map((p) => p.token.address.toLowerCase())), failed };
}

/** Sends a holder's own dividends to their wallet. Used by the Earn page, the profile and the token page. */
export async function claimWalletDividends(ctx: { chainKey: ChainKey; walletClient: WalletClient; account: Address; pool: Address; onConfirm?: (summary: string) => void }): Promise<void> {
  const client = getPublicClient(ctx.chainKey);
  const request = { account: ctx.account, address: ctx.pool, abi: holderDividendPoolAbi, functionName: "claim" } as const;
  await preflightContract(client, request);
  const gas = await bufferedContractGas(client, request);
  const hash = await guarded({ walletClient: ctx.walletClient, account: ctx.account, onConfirm: ctx.onConfirm }, { kind: "claim-dividends" }).writeContract({
    ...request,
    chain: viemChainFor(ctx.chainKey),
    gas,
  });
  await waitForSuccessfulReceipt(client, hash, "Claim");
}
