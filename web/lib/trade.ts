import { encodeFunctionData, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt, type WalletClient } from "viem";
import { CHAINS, viemChainFor, type ChainKey } from "./chains";
import { POOL_FEE } from "./config";
import { erc20Abi, poolAbi, quoterAbi, quoterPathAbi, swapRouterAbi, taxRouterAbi } from "./abi";
import { getPublicClient, quoteSwap } from "./rpc";
import { hopPath } from "./hopPath";
import { quoteByAddress } from "./quotes";
import { findSuite, suiteForToken } from "./suites";
import { bufferedContractGas } from "./gasBuffer";
import { preflightContract } from "./preflight";
import { READ_TIMEOUT_MS, withTimeout } from "./formErrors";
import { waitForSuccessfulReceipt, type SentTransaction } from "./receipts";
import { readPendingNonce } from "./wallet";
import { guarded, independentClient, isRevert, type TradeIntent } from "./txGuard";
import { NO_GAS_MESSAGE, POOL_EMPTY_CODE, ROUTE_EMPTY_CODE, type TradeStage } from "./tradeChecks";
import {
  applyBuyTaxToInput,
  applySellTaxToOutput,
  computeMinAmountOut,
  computePriceImpactBps,
  HIGH_PRICE_IMPACT_BPS,
  hopConversionLegs,
  hopSpotQuotePerOkb,
  isTaxedHopBlocked,
  MAX_SLIPPAGE_PCT,
  MIN_SLIPPAGE_PCT,
  parseSlippageBps,
  taxedHopBlockedMessage,
} from "./tradeMath";

export {
  applyBuyTaxToInput,
  applySellTaxToOutput,
  computeMinAmountOut,
  computePriceImpactBps,
  HIGH_PRICE_IMPACT_BPS,
  hopConversionLegs,
  hopSpotQuotePerOkb,
  isTaxedHopBlocked,
  MAX_SLIPPAGE_PCT,
  MIN_SLIPPAGE_PCT,
  parseSlippageBps,
  taxedHopBlockedMessage,
  hopPath,
};

const ADDRESS_THIS = "0x0000000000000000000000000000000000000002" as const;

const v3FactoryAbi = [
  {
    type: "function",
    name: "getPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "fee", type: "uint24" },
    ],
    outputs: [{ type: "address" }],
  },
] as const;

const poolToken0Abi = [
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

/**
 * Reads the spot rate of the OKB conversion leg(s) for a non-OKB quote: quote smallest-units per 1 OKB.
 * Returns null when the quote is OKB, has no hop route, or a pool cannot be read.
 */
export async function readHopSpotQuotePerOkb(chainKey: ChainKey, quote: Address): Promise<bigint | null> {
  const legs = hopConversionLegs(quoteByAddress(quote));
  const factory = CHAINS[chainKey].v3Factory;
  if (!legs || !factory) return null;
  const client = getPublicClient(chainKey);
  try {
    const priced: { sqrtPriceX96: bigint; tokenInIsToken0: boolean }[] = [];
    for (const leg of legs) {
      const pool = (await client.readContract({
        address: factory,
        abi: v3FactoryAbi,
        functionName: "getPool",
        args: [leg.tokenIn, leg.tokenOut, leg.fee],
      })) as Address;
      if (!pool || /^0x0{40}$/i.test(pool)) return null;
      const [slot0, token0] = await Promise.all([
        client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }) as Promise<readonly [bigint, ...unknown[]]>,
        client.readContract({ address: pool, abi: poolToken0Abi, functionName: "token0" }) as Promise<Address>,
      ]);
      priced.push({
        sqrtPriceX96: slot0[0],
        tokenInIsToken0: token0.toLowerCase() === leg.tokenIn.toLowerCase(),
      });
    }
    return hopSpotQuotePerOkb(priced);
  } catch {
    return null;
  }
}

/**
 * Reads the token pool's full-precision spot price (slot0 sqrtPriceX96) and token ordering, used for
 * price impact. Returns null when the pool cannot be read.
 */
export async function readPoolSpotPrice(
  chainKey: ChainKey,
  pool: Address,
  token: Address,
): Promise<{ sqrtPriceX96: bigint; tokenIsToken0: boolean } | null> {
  if (!pool || /^0x0{40}$/i.test(pool)) return null;
  const client = getPublicClient(chainKey);
  try {
    const [slot0, token0] = await Promise.all([
      client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }) as Promise<readonly [bigint, ...unknown[]]>,
      client.readContract({ address: pool, abi: poolToken0Abi, functionName: "token0" }) as Promise<Address>,
    ]);
    if (!slot0[0] || slot0[0] <= 0n) return null;
    return { sqrtPriceX96: slot0[0], tokenIsToken0: token0.toLowerCase() === token.toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * TaxRouter of the suite that launched the token. Only taxed trades go through it, so an unknown
 * suite stops those here and leaves plain Uniswap swaps working.
 */
function taxRouterFor(opts: { factory: Address | undefined; extraTaxBps?: number }): Address | undefined {
  return (opts.extraTaxBps ?? 0) > 0 ? suiteForToken(opts).taxRouter : findSuite(opts.factory)?.taxRouter;
}

export async function quoteTrade(opts: {
  chainKey: ChainKey;
  token: Address;
  /** Launch factory of the token (TokenRow.factory). */
  factory: Address | undefined;
  quote: Address;
  extraTaxBps?: number;
  side: "buy" | "sell";
  payWithOkb: boolean;
  amountIn: bigint;
  /** Reads the price here instead of through OKPad's server. */
  client?: PublicClient;
}): Promise<bigint> {
  const chain = CHAINS[opts.chainKey];
  const client = opts.client ?? getPublicClient(opts.chainKey);
  if (!chain.quoterV2 || opts.amountIn <= 0n) return 0n;
  const asset = quoteByAddress(opts.quote);
  const extraTaxBps = opts.extraTaxBps ?? 0;
  const taxRouter = taxRouterFor(opts);
  const taxed = extraTaxBps > 0 && Boolean(taxRouter);
  const quoteIsOkb = asset?.kind === "okb";
  if (
    isTaxedHopBlocked({
      extraTaxBps,
      hasTaxRouter: Boolean(taxRouter),
      payWithOkb: opts.payWithOkb,
      quoteIsOkb,
    })
  ) {
    throw new Error(taxedHopBlockedMessage(asset?.symbol ?? "quote", extraTaxBps));
  }
  const useHop = Boolean(opts.payWithOkb && asset && asset.kind !== "okb");
  if (!useHop) {
    const tokenIn = opts.side === "buy" ? (quoteIsOkb ? chain.wokb! : opts.quote) : opts.token;
    const tokenOut = opts.side === "buy" ? opts.token : (quoteIsOkb ? chain.wokb! : opts.quote);
    if (opts.side === "buy") {
      const { swapIn } = taxed ? applyBuyTaxToInput(opts.amountIn, extraTaxBps) : { swapIn: opts.amountIn };
      if (swapIn <= 0n) return 0n;
      if (!opts.client) return quoteSwap(opts.chainKey, tokenIn, tokenOut, swapIn);
      const { result: bought } = await client.simulateContract({
        address: chain.quoterV2,
        abi: quoterAbi,
        functionName: "quoteExactInputSingle",
        args: [{ tokenIn, tokenOut, amountIn: swapIn, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
      });
      return bought[0];
    }
    const { result: sold } = await client.simulateContract({
      address: chain.quoterV2,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn: opts.amountIn, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
    });
    const rawOut = sold[0];
    assertPoolCanPay(rawOut, sold[1]);
    if (!taxed) return rawOut;
    return applySellTaxToOutput(rawOut, extraTaxBps).netOut;
  }
  const path = hopPath(opts.quote, opts.token, opts.side === "buy");
  if (!path) return 0n;
  const { result } = await client.simulateContract({
    address: chain.quoterV2,
    abi: quoterPathAbi,
    functionName: "quoteExactInput",
    args: [path, opts.amountIn],
  });
  if (opts.side === "sell") assertPoolCanPay(result[0], result[1][0]);
  // Any pool on the way that runs out takes only part of the amount, and the rest would stay in the router.
  if (result[1].some(ranOut)) throw new Error(ROUTE_EMPTY_CODE);
  return result[0];
}

/** Uniswap's outermost prices. A swap that ends on one ran out of liquidity before using the whole amount. */
const MIN_SQRT_PRICE_AFTER = 4295128740n;
const MAX_SQRT_PRICE_AFTER = 1461446703485210103287273052203988822378723970341n;

const ranOut = (sqrtPriceAfter: bigint) => sqrtPriceAfter <= MIN_SQRT_PRICE_AFTER || sqrtPriceAfter >= MAX_SQRT_PRICE_AFTER;

/**
 * Stops a sell the pool can only fill in part. The router would take what it can and, for a taxed token,
 * the unsold rest would stay in the tax contract.
 */
export function assertPoolCanPay(amountOut: bigint, sqrtPriceAfter: bigint | undefined) {
  if (amountOut <= 0n || (sqrtPriceAfter !== undefined && ranOut(sqrtPriceAfter))) {
    throw new Error(POOL_EMPTY_CODE);
  }
}

type ContractCall = { address: Address; abi: Abi; functionName: string; args: readonly unknown[]; value?: bigint };

type TradeRoute = {
  chainKey: ChainKey;
  account: Address;
  token: Address;
  /** Launch factory of the token (TokenRow.factory). */
  factory: Address | undefined;
  quote: Address;
  extraTaxBps: number;
  side: "buy" | "sell";
  payWithOkb: boolean;
  amountIn: bigint;
  minOut: bigint;
};

/** The one contract call that makes this trade, and which token the contract must be allowed to take first. */
export function tradeCall(opts: TradeRoute): { call: ContractCall; spends: Address | null } {
  const chain = CHAINS[opts.chainKey];
  if (!chain.swapRouter02 || !chain.wokb) throw new Error("Trading works on X Layer (chain 196) only.");
  const asset = quoteByAddress(opts.quote);
  const taxRouter = taxRouterFor(opts);
  const taxed = opts.extraTaxBps > 0 && Boolean(taxRouter);
  const quoteIsOkb = asset?.kind === "okb";
  if (
    isTaxedHopBlocked({
      extraTaxBps: opts.extraTaxBps,
      hasTaxRouter: Boolean(taxRouter),
      payWithOkb: opts.payWithOkb,
      quoteIsOkb,
    })
  ) {
    throw new Error(taxedHopBlockedMessage(asset?.symbol ?? "quote", opts.extraTaxBps));
  }
  const useHop = Boolean(opts.payWithOkb && asset && asset.kind !== "okb");
  if (opts.minOut <= 0n) {
    throw new Error("Live quote unavailable. Cannot submit trade without slippage protection.");
  }
  const { token, account, amountIn, minOut } = opts;
  const buy = opts.side === "buy";

  if (taxed) {
    const tax = { address: taxRouter as Address, abi: taxRouterAbi as Abi };
    if (buy && quoteIsOkb) return { call: { ...tax, functionName: "buyWithOkb", args: [token, minOut], value: amountIn }, spends: null };
    if (buy) return { call: { ...tax, functionName: "buyWithQuote", args: [token, amountIn, minOut] }, spends: opts.quote };
    return { call: { ...tax, functionName: "sellForQuote", args: [token, amountIn, minOut] }, spends: token };
  }

  const router = { address: chain.swapRouter02, abi: swapRouterAbi as Abi };
  const single = (tokenIn: Address, tokenOut: Address, recipient: Address) =>
    ({ tokenIn, tokenOut, fee: POOL_FEE, recipient, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }) as const;
  const unwrap = () => encodeFunctionData({ abi: swapRouterAbi, functionName: "unwrapWETH9", args: [minOut, account] });

  if (buy) {
    if (useHop) {
      const path = hopPath(opts.quote, token, true);
      if (!path) throw new Error("There is no route from OKB for this pair. Pay with the pair token instead.");
      return {
        call: { ...router, functionName: "exactInput", args: [{ path, recipient: account, amountIn, amountOutMinimum: minOut }], value: amountIn },
        spends: null,
      };
    }
    if (opts.payWithOkb || quoteIsOkb) {
      return { call: { ...router, functionName: "exactInputSingle", args: [single(chain.wokb, token, account)], value: amountIn }, spends: null };
    }
    return { call: { ...router, functionName: "exactInputSingle", args: [single(opts.quote, token, account)] }, spends: opts.quote };
  }

  if (useHop) {
    const path = hopPath(opts.quote, token, false);
    if (!path) throw new Error("There is no route to OKB for this pair. Get paid in the pair token instead.");
    // Multi-hop sell ends in WOKB; route to SwapRouter02 and unwrapWETH9 so the seller receives native OKB.
    const swap = encodeFunctionData({
      abi: swapRouterAbi,
      functionName: "exactInput",
      args: [{ path, recipient: ADDRESS_THIS, amountIn, amountOutMinimum: minOut }],
    });
    return { call: { ...router, functionName: "multicall", args: [[swap, unwrap()]] }, spends: token };
  }
  if (quoteIsOkb || opts.payWithOkb) {
    const swap = encodeFunctionData({ abi: swapRouterAbi, functionName: "exactInputSingle", args: [single(token, chain.wokb, ADDRESS_THIS)] });
    return { call: { ...router, functionName: "multicall", args: [[swap, unwrap()]] }, spends: token };
  }
  return { call: { ...router, functionName: "exactInputSingle", args: [single(token, opts.quote, account)] }, spends: token };
}

/** `detail` is what the wallet is about to be asked: what leaves, the least that comes back, which contract. */
export type TradeStep = { stage: TradeStage; message: string; txHash?: Hex; detail?: string };

/** Approves when needed, checks the trade against the chain, asks the wallet, and waits for X Layer to confirm. */
export async function executeTrade(
  opts: TradeRoute & {
    walletClient: WalletClient;
    /** Used again on a price read past OKPad's server, right before the wallet opens. */
    slippageBps: number;
    symbol?: string;
    quoteDecimals?: number;
    onStep?: (step: TradeStep) => void;
  },
): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  const client = getPublicClient(opts.chainKey);
  const { call: planned, spends } = tradeCall(opts);
  const step = (stage: TradeStage, message: string, txHash?: Hex, detail?: string) => opts.onStep?.({ stage, message, txHash, detail });
  const intent: TradeIntent = {
    kind: "trade",
    side: opts.side,
    token: opts.token,
    symbol: opts.symbol,
    quote: opts.quote,
    quoteDecimals: opts.quoteDecimals,
    extraTaxBps: opts.extraTaxBps,
    payWithOkb: opts.payWithOkb,
    amountIn: opts.amountIn,
    minOut: opts.minOut,
    quotedAt: Date.now(),
  };
  const approved = spends ? await ensureAllowance({ ...opts, symbol: opts.symbol ?? "the token", onStep: step }, intent, spends, planned.address, opts.amountIn) : false;

  step("check", "Checking the trade…");
  // Approving can take minutes, and the first price came through OKPad's server. The least this trade
  // accepts can only go up from what the page showed, never down.
  let quotedAt = Date.now();
  const direct = await withTimeout(quoteTrade({ ...opts, client: independentClient(opts.walletClient) }), READ_TIMEOUT_MS).catch((err: unknown) => {
    // A sale must not depend on two public nodes. The page's own price still sets the least it accepts.
    if (opts.side !== "sell" || isRevert(err) || (err instanceof Error && err.message === POOL_EMPTY_CODE)) throw err;
    quotedAt = Date.now();
    return withTimeout(quoteTrade({ ...opts, client: undefined }), READ_TIMEOUT_MS);
  });
  const minOut = raisedMinOut(opts.minOut, direct, opts.slippageBps);
  const { call } = tradeCall({ ...opts, minOut });
  const request = { account: opts.account, ...call };
  for (let tries = approved ? 4 : 1; ; ) {
    try {
      await withTimeout(preflightContract(client, request), READ_TIMEOUT_MS);
      break;
    } catch (err) {
      // Another X Layer node can take a moment to see an approval that was just confirmed.
      tries -= 1;
      if (tries <= 0) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1_200));
    }
  }
  const [gas, gasPrice, okb] = await withTimeout(
    Promise.all([
      bufferedContractGas(client, request),
      client.getGasPrice().catch(() => 0n),
      client.getBalance({ address: opts.account }).catch(() => null),
    ]),
    READ_TIMEOUT_MS,
  );
  if (okb !== null && gas !== undefined && okb < (call.value ?? 0n) + gas * gasPrice) throw new Error(NO_GAS_MESSAGE);

  const sent = await sentTrade(opts.walletClient, client, opts.account, call);
  const hash = await guarded(
    {
      walletClient: opts.walletClient,
      account: opts.account,
      saleClient: client,
      onConfirm: (summary) => step("sign", `${approved ? "Step 2 of 2: confirm" : "Confirm"} the ${opts.side} in your wallet.`, undefined, summary),
    },
    { ...intent, minOut, quotedAt },
  ).writeContract({
    ...call,
    account: opts.account,
    chain: viemChainFor(opts.chainKey),
    gas,
  });
  step("sent", "Sent. Waiting for X Layer to confirm.", hash);
  const receipt = await waitForSuccessfulReceipt(client, hash, "Trade", sent);
  return { hash: receipt.transactionHash ?? hash, receipt };
}

/** Nonce and calldata of the call about to be sent, so a speed-up can be matched if the first hash disappears. */
async function sentTrade(
  walletClient: WalletClient,
  client: PublicClient,
  account: Address,
  call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[]; value?: bigint },
): Promise<SentTransaction | undefined> {
  try {
    // Ask the wallet, not OKPad's RPC proxy, which does not serve eth_getTransactionCount.
    const [nonce, fromBlock] = await Promise.all([
      withTimeout(readPendingNonce(walletClient, account), READ_TIMEOUT_MS),
      withTimeout(client.getBlockNumber({ cacheTime: 0 }), READ_TIMEOUT_MS).catch(() => undefined),
    ]);
    if (nonce === undefined) return undefined;
    return {
      from: account,
      nonce,
      fromBlock,
      to: call.address,
      data: encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args as never }),
      value: call.value ?? 0n,
    };
  } catch {
    return undefined;
  }
}

/** The higher of the amount already promised on the page and what the current price allows after slippage. */
export function raisedMinOut(shown: bigint, quote: bigint, slippageBps: number): bigint {
  if (quote <= 0n) throw new Error("Live quote unavailable. Cannot submit trade without slippage protection.");
  const now = computeMinAmountOut(quote, slippageBps);
  return now > shown ? now : shown;
}

/** Returns true when the wallet had to approve something first. The approval covers this amount only. */
async function ensureAllowance(
  opts: {
    chainKey: ChainKey;
    walletClient: WalletClient;
    account: Address;
    side: "buy" | "sell";
    symbol: string;
    quote: Address;
    onStep: (stage: TradeStage, message: string, txHash?: Hex, detail?: string) => void;
  },
  intent: TradeIntent,
  token: Address,
  spender: Address,
  amount: bigint,
): Promise<boolean> {
  const client = getPublicClient(opts.chainKey);
  const symbol = opts.side === "sell" ? opts.symbol : (quoteByAddress(opts.quote)?.symbol ?? "the pair token");
  const current = await withTimeout(
    client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [opts.account, spender] }) as Promise<bigint>,
    READ_TIMEOUT_MS,
  );
  if (current >= amount) return false;
  const approve = async (value: bigint, ask: string, label: string) => {
    const request = { account: opts.account, address: token, abi: erc20Abi, functionName: "approve", args: [spender, value] } as const;
    const gas = await withTimeout(bufferedContractGas(client, request), READ_TIMEOUT_MS);
    const sent = await sentTrade(opts.walletClient, client, opts.account, request);
    const hash = await guarded(
      { walletClient: opts.walletClient, account: opts.account, saleClient: client, onConfirm: (summary) => opts.onStep("approve", ask, undefined, summary) },
      // The amount and target are what is checked here; the price is read again before the trade itself.
      { kind: "approve", amount: value, for: intent },
    ).writeContract({
      ...request,
      chain: viemChainFor(opts.chainKey),
      gas,
    });
    opts.onStep("approving", "Approval sent. Waiting for X Layer to confirm.", hash);
    await waitForSuccessfulReceipt(client, hash, label, sent);
  };
  // Reset non-zero allowance to 0 first so USDT-style ERC-20s do not revert on approve(spender, amount).
  if (current > 0n) await approve(0n, `First clear an old ${symbol} approval in your wallet.`, "Approval reset");
  await approve(amount, `Step 1 of 2: approve ${symbol} in your wallet. This lets the trade use this amount only.`, "Approval");
  return true;
}
