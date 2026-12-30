/**
 * Creator fee collection and claims across protocol suites.
 *
 * Each suite has its own LpLocker and FeeRouter, so pool fees are collected through the suite that
 * launched the token, and claims take one transaction per fee router (and per ERC-20 quote).
 */
import type { Address, Hash, PublicClient, WalletClient } from "viem";
import { feeRouterAbi, lpLockerAbi } from "./abi";
import { viemChainFor, type ChainKey } from "./chains";
import { isRevertError, plainActionError } from "./formErrors";
import { formatOkb, formatQuote } from "./format";
import { bufferedContractGas } from "./gasBuffer";
import { preflightContract } from "./preflight";
import { waitForSuccessfulReceipt } from "./receipts";
import type { CreatorOkbFees, CreatorQuoteFeeRow } from "./rpc";
import { guarded } from "./txGuard";
import { suiteContractsLabel, suiteForToken, type ProtocolSuite } from "./suites";

type FeeContext = {
  chainKey: ChainKey;
  client: PublicClient;
  walletClient: WalletClient;
  account: Address;
  /** Shows what the wallet is about to be asked. */
  onConfirm?: (summary: string) => void;
};

/** Checks that a token's pool fees can be collected. Throws the plain reason when they cannot. */
export async function preflightPoolFees(
  ctx: Pick<FeeContext, "client" | "account">,
  token: { address: Address; factory?: Address },
): Promise<void> {
  await preflightContract(ctx.client, {
    account: ctx.account,
    address: suiteForToken(token).lpLocker,
    abi: lpLockerAbi,
    functionName: "collectFeesForToken",
    args: [token.address],
  });
}

/** Collects a token's pool fees through the LpLocker of the suite that launched it. */
export async function collectPoolFees(ctx: FeeContext, token: { address: Address; factory?: Address }): Promise<Hash> {
  const { chainKey, client, walletClient, account } = ctx;
  const address = suiteForToken(token).lpLocker;
  const gas = await bufferedContractGas(client, {
    account,
    address,
    abi: lpLockerAbi,
    functionName: "collectFeesForToken",
    args: [token.address],
  });
  const hash = await guarded({ walletClient, account, onConfirm: ctx.onConfirm }, { kind: "collect-fees", token: token.address }).writeContract({
    account,
    chain: viemChainFor(chainKey),
    address,
    abi: lpLockerAbi,
    functionName: "collectFeesForToken",
    args: [token.address],
    gas,
  });
  await waitForSuccessfulReceipt(client, hash, "Transaction");
  return hash;
}

/** Why a collect run stopped. Fees collected before that are safe, so it never says "Nothing was sent." then. */
export function plainCollectError(error: unknown, collected: number, fallback: string): string {
  const plain = plainActionError(error, fallback);
  if (collected === 0) return plain;
  return `Fees of ${collected} ${collected === 1 ? "token were" : "tokens were"} collected. For the next one: ${plain.replace(" Nothing was sent.", "")}`;
}

/** One claim transaction: a fee router's OKB balance (quote null) or one of its ERC-20 quote balances. */
export type CreatorClaim = {
  suite: ProtocolSuite;
  quote: Address | null;
  symbol: string;
  decimals: number;
  amount: bigint;
};

export type CreatorClaimOutcome = {
  claimed: CreatorClaim[];
  failed: { claim: CreatorClaim; error: unknown }[];
  /** Claims never tried because the wallet cancelled or a transaction was left unconfirmed. */
  skipped: CreatorClaim[];
  lastBlock: bigint | undefined;
};

/** Claim transactions needed to empty every router, grouped by router with the current suite first. */
export function planCreatorClaims(
  okb: Pick<CreatorOkbFees, "rows">,
  quotes: readonly CreatorQuoteFeeRow[],
): CreatorClaim[] {
  const claims: CreatorClaim[] = [
    ...okb.rows.map((row) => ({ suite: row.suite, quote: null, symbol: "OKB", decimals: 18, amount: row.amount })),
    ...quotes.map((row) => ({
      suite: row.suite,
      quote: row.address,
      symbol: row.symbol,
      decimals: row.decimals,
      amount: row.amount,
    })),
  ];
  return claims.sort((a, b) => Number(a.suite.legacy) - Number(b.suite.legacy));
}

/**
 * Runs the claims one at a time. A claim that fails its checks or reverts does not block the others,
 * so one router's problem never holds back another's fees. A cancelled or unconfirmed transaction
 * stops the run instead of prompting again. Throws the first error when nothing was claimed.
 */
export async function claimCreatorBalances(
  ctx: FeeContext,
  claims: readonly CreatorClaim[],
  onProgress?: (message: string) => void,
): Promise<CreatorClaimOutcome> {
  const { chainKey, client, walletClient, account } = ctx;
  const outcome: CreatorClaimOutcome = { claimed: [], failed: [], skipped: [], lastBlock: undefined };
  for (let index = 0; index < claims.length; index += 1) {
    const claim = claims[index];
    const step = claims.length > 1 ? ` (${index + 1} of ${claims.length})` : "";
    const ask = `Confirm the ${claimAmount(claim)} claim from the ${suiteContractsLabel(claim.suite)} in your wallet${step}…`;
    onProgress?.(ask);
    const call = claim.quote
      ? ({ functionName: "claimCreatorFeesQuote", args: [claim.quote] } as const)
      : ({ functionName: "claimCreatorFees", args: [] } as const);
    const request = { account, address: claim.suite.feeRouter, abi: feeRouterAbi, ...call };
    let prompted = false;
    try {
      await preflightContract(client, request);
      const gas = await bufferedContractGas(client, request);
      prompted = true;
      const hash = await guarded(
        { walletClient, account, onConfirm: (summary) => onProgress?.(`${ask} ${summary}`) },
        { kind: "claim-fees", quote: claim.quote },
      ).writeContract({
        ...request,
        chain: viemChainFor(chainKey),
        gas,
      });
      const receipt = await waitForSuccessfulReceipt(client, hash, "Claim");
      outcome.lastBlock = receipt.blockNumber;
      outcome.claimed.push(claim);
    } catch (error) {
      outcome.failed.push({ claim, error });
      if (prompted && !isRevertError(error)) {
        outcome.skipped.push(...claims.slice(index + 1));
        break;
      }
    }
  }
  if (outcome.claimed.length === 0 && outcome.failed.length > 0) throw outcome.failed[0].error;
  return outcome;
}

function claimAmount(claim: Pick<CreatorClaim, "quote" | "symbol" | "decimals" | "amount">): string {
  const value = claim.quote ? formatQuote(claim.amount, claim.decimals) : formatOkb(claim.amount);
  return `${value} ${claim.symbol}`;
}

/** "1.2 OKB and 5 USDC from the current contracts, 0.3 OKB from the V1.5 contracts" */
export function describeClaims(claims: readonly CreatorClaim[]): string {
  const bySuite = new Map<ProtocolSuite, string[]>();
  for (const claim of claims) {
    const amounts = bySuite.get(claim.suite) ?? [];
    amounts.push(claimAmount(claim));
    bySuite.set(claim.suite, amounts);
  }
  return [...bySuite].map(([suite, amounts]) => `${amounts.join(" and ")} from the ${suiteContractsLabel(suite)}`).join(", ");
}

const READ_FAILED_NOTE = "Some fee balances could not be read. Try claiming again in a moment.";

/** Message for a finished claim run: what was claimed, from where, and anything still waiting. */
export function claimResultNote(
  outcome: CreatorClaimOutcome,
  readFailed: boolean,
): { tone: "success" | "error"; message: string } {
  const parts = [`Creator fees claimed: ${describeClaims(outcome.claimed)}.`];
  if (outcome.failed.length > 0) {
    const waiting = [...outcome.failed.map((row) => row.claim), ...outcome.skipped];
    parts.push(`Not claimed yet: ${describeClaims(waiting)}.`);
    // Other claims in this run did go through, so drop the generic "Nothing was sent."
    parts.push(plainActionError(outcome.failed[0].error, "That claim failed. Try again.").replace(" Nothing was sent.", ""));
  }
  if (readFailed) parts.push(READ_FAILED_NOTE);
  return { tone: outcome.failed.length > 0 ? "error" : "success", message: parts.join(" ") };
}

/** One row per quote symbol, summed across fee routers, for display. */
export function combineQuoteFees(
  rows: readonly CreatorQuoteFeeRow[],
): { symbol: string; decimals: number; amount: bigint }[] {
  const totals = new Map<string, { symbol: string; decimals: number; amount: bigint }>();
  for (const row of rows) {
    const key = row.address.toLowerCase();
    const total = totals.get(key);
    if (total) total.amount += row.amount;
    else totals.set(key, { symbol: row.symbol, decimals: row.decimals, amount: row.amount });
  }
  return [...totals.values()];
}

/** Note under a claimable OKB total: which part sits on earlier contracts, or that the total is partial. */
export function claimableNote(fees: CreatorOkbFees): string | null {
  const parts: string[] = [];
  const legacy = fees.rows.filter((row) => row.suite.legacy);
  if (legacy.length > 0) {
    const amounts = legacy.map((row) => `${formatOkb(row.amount)} OKB on the ${suiteContractsLabel(row.suite)}`);
    parts.push(`Includes ${amounts.join(", ")}. Each set of contracts needs its own claim transaction.`);
  }
  if (fees.failed) parts.push("Some balances could not be read, so this total may be too low.");
  return parts.length > 0 ? parts.join(" ") : null;
}
