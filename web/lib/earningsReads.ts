/** Chain reads for the Earn page: fees still in the pools, and holder dividends one wallet can claim. */
import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type WalletClient } from "viem";
import { erc20Abi, holderDividendFactoryAbi, holderDividendPoolAbi, lpLockerAbi, nonfungiblePositionManagerAbi } from "./abi";
import { viemChainFor, type ChainKey } from "./chains";
import { NONFUNGIBLE_POSITION_MANAGER_ADDRESS, ZERO_ADDRESS } from "./config";
import { creatorShareOf, dividendPoolFor } from "./earnings";
import { dividendWalletAmounts, singleDividendClaim } from "./dividendClaims";
import { bufferedContractGas } from "./gasBuffer";
import { preflightContract } from "./preflight";
import { quoteByAddress } from "./quotes";
import { waitForSuccessfulReceipt } from "./receipts";
import { getPublicClient, mapWithConcurrency, multicall, type TokenRow } from "./rpc";
import { findSuite } from "./suites";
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
  balance: bigint | null;
};

export type DividendPoolSummary = {
  token: TokenRow;
  pool: Address;
  symbol: string;
  decimals: number;
  /** Amount actually paid to holders, or null if the read failed. */
  paid: bigint | null;
  /** Wallet claimable amount, or null if the read failed. */
  claimable: bigint | null;
};

export type DividendRead = {
  account?: Address;
  chainKey?: ChainKey;
  /** Tokens whose fees go to holders and that this wallet holds or can still claim from. */
  rows: DividendRow[];
  pools?: DividendPoolSummary[];
  /** Lower-case addresses of every token that pays its holders. */
  paying: Set<string>;
  failed: boolean;
};

/** Whether each token's fees go to its holders, by lower-case address. Tokens that could not be read are left out. */
export async function readPayingTokens(chainKey: ChainKey, tokens: readonly TokenRow[]): Promise<Map<string, boolean>> {
  const found = await readAll(
    chainKey,
    tokens.map((t) => ({ target: findSuite(t.factory)?.dividendFactory || ZERO_ADDRESS, abi: holderDividendFactoryAbi as Abi, functionName: "poolOf", args: [t.address] })),
  );
  return new Map(tokens.flatMap((t, i) => (typeof found[i] === "string" ? [[t.address.toLowerCase(), dividendPoolFor(t, found[i] as string) !== null] as const] : [])));
}

export async function readWalletDividends(chainKey: ChainKey, tokens: readonly TokenRow[], account: Address): Promise<DividendRead> {
  const factories = tokens.map((t) => findSuite(t.factory)?.dividendFactory || ZERO_ADDRESS);
  const found = await readAll(chainKey, [
    ...tokens.map((t, i) => ({ target: factories[i], abi: holderDividendFactoryAbi as Abi, functionName: "poolOf", args: [t.address] })),
  ]);
  let failed = found.some((value) => typeof value !== "string");
  const pools = tokens.flatMap((token, i) => {
    const pool = dividendPoolFor(token, found[i] as string | null);
    return pool ? [{ token, pool }] : [];
  });
  const totalClaimedAbi = [{ type: "function", name: "totalClaimed", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const;
  const FIELDS = 4;
  const values = await readAll(
    chainKey,
    pools.flatMap(({ token, pool }): Call[] => [
      { target: pool, abi: holderDividendPoolAbi as Abi, functionName: "pendingRewards", args: [account] },
      { target: pool, abi: holderDividendPoolAbi as Abi, functionName: "rewardAsset" },
      { target: token.address, abi: erc20Abi as Abi, functionName: "balanceOf", args: [account] },
      { target: pool, abi: totalClaimedAbi, functionName: "totalClaimed" },
    ]),
  );
  const rows: DividendRow[] = [];
  const summaries: DividendPoolSummary[] = [];
  pools.forEach(({ token, pool }, i) => {
    const [amount, asset, balance, paid] = values.slice(i * FIELDS, i * FIELDS + FIELDS);
    if (typeof asset !== "string") {
      failed = true;
      return;
    }
    const native = asset.toLowerCase() === ZERO_ADDRESS;
    const quote = native ? undefined : (quoteByAddress(asset) ?? quoteByAddress(token.quote));
    const meta = { symbol: native ? "OKB" : (quote?.symbol ?? token.quoteSymbol), decimals: native ? 18 : (quote?.decimals ?? token.quoteDecimals) };
    summaries.push({ token, pool, ...meta, paid: typeof paid === "bigint" ? paid : null, claimable: typeof amount === "bigint" ? amount : null });
    if (typeof paid !== "bigint" || typeof amount !== "bigint" || typeof balance !== "bigint") failed = true;
    const walletAmounts = dividendWalletAmounts(amount, balance);
    if (walletAmounts) rows.push({ token, pool, ...meta, ...walletAmounts });
  });
  rows.sort((a, b) => Number(b.amount > 0n) - Number(a.amount > 0n));
  return { account, chainKey, rows, pools: summaries, paying: new Set(pools.map((p) => p.token.address.toLowerCase())), failed };
}

/** Sends a holder's own dividends to their wallet. Same checks as Claim now on the token page. */
export async function claimWalletDividends(ctx: { chainKey: ChainKey; walletClient: WalletClient; account: Address; pool: Address; onConfirm?: (summary: string) => void }): Promise<void> {
  return singleDividendClaim(`${ctx.chainKey}:${ctx.account}:${ctx.pool}`, async () => {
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
  });
}
