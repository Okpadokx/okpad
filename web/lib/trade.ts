import { encodeFunctionData, encodePacked, type Address, type Hex, type WalletClient } from "viem";
import { CHAINS, viemChainFor, type ChainKey } from "./chains";
import { POOL_FEE } from "./config";
import { erc20Abi, poolAbi, quoterPathAbi, swapRouterAbi, taxRouterAbi } from "./abi";
import { getPublicClient, quoteSwap } from "./rpc";
import { quoteByAddress } from "./quotes";
import { findSuite, suiteForToken } from "./suites";
import { bufferedContractGas } from "./gasBuffer";
import { preflightContract } from "./preflight";
import { waitForSuccessfulReceipt } from "./receipts";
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
};

const ADDRESS_THIS = "0x0000000000000000000000000000000000000002" as const;

export function hopPath(quote: Address, token: Address, buy: boolean): `0x${string}` | null {
  const asset = quoteByAddress(quote);
  const wokb = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
  if (!asset || asset.kind === "okb") return null;
  if (asset.kind === "usdc") {
    return buy
      ? encodePacked(["address", "uint24", "address", "uint24", "address"], [wokb, 500, quote, POOL_FEE, token])
      : encodePacked(["address", "uint24", "address", "uint24", "address"], [token, POOL_FEE, quote, 500, wokb]);
  }
  if (!asset.hop) return null;
  return buy
    ? encodePacked(
        ["address", "uint24", "address", "uint24", "address", "uint24", "address"],
        [wokb, asset.hop.feeIn, asset.hop.token, asset.hop.feeOut, quote, POOL_FEE, token],
      )
    : encodePacked(
        ["address", "uint24", "address", "uint24", "address", "uint24", "address"],
        [token, POOL_FEE, quote, asset.hop.feeOut, asset.hop.token, asset.hop.feeIn, wokb],
      );
}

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
}): Promise<bigint> {
  const chain = CHAINS[opts.chainKey];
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
      return quoteSwap(opts.chainKey, tokenIn, tokenOut, swapIn);
    }
    const rawOut = await quoteSwap(opts.chainKey, tokenIn, tokenOut, opts.amountIn);
    if (!taxed) return rawOut;
    return applySellTaxToOutput(rawOut, extraTaxBps).netOut;
  }
  const path = hopPath(opts.quote, opts.token, opts.side === "buy");
  if (!path) return 0n;
  const client = getPublicClient(opts.chainKey);
  const { result } = await client.simulateContract({
    address: chain.quoterV2,
    abi: quoterPathAbi,
    functionName: "quoteExactInput",
    args: [path, opts.amountIn],
  });
  return result[0];
}

export async function executeTrade(opts: {
  chainKey: ChainKey;
  walletClient: WalletClient;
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
  onProgress?: (message: string) => void;
}): Promise<Hex> {
  const chain = CHAINS[opts.chainKey];
  if (!chain.swapRouter02 || !chain.wokb) throw new Error("Uniswap V3 is available on X Layer Mainnet 196.");
  const client = getPublicClient(opts.chainKey);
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
  const minAmountOut = opts.minOut;

  if (taxed) {
    if (opts.side === "buy" && asset?.kind === "okb") {
      opts.onProgress?.("Checking OKB balance…");
      const balance = await client.getBalance({ address: opts.account });
      if (balance < opts.amountIn) throw new Error("Insufficient OKB balance.");
      await preflightContract(client, {
        account: opts.account,
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithOkb",
        args: [opts.token, minAmountOut],
        value: opts.amountIn,
      });
      opts.onProgress?.("Confirm buy in wallet…");
      const gas = await bufferedContractGas(client, {
        account: opts.account,
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithOkb",
        args: [opts.token, minAmountOut],
        value: opts.amountIn,
      });
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithOkb",
        args: [opts.token, minAmountOut],
        value: opts.amountIn,
        gas,
      });
      opts.onProgress?.("Waiting for X Layer confirmation…");
      await waitForSuccessfulReceipt(client, hash, "Trade");
      return hash;
    }
    if (opts.side === "buy") {
      await ensureBalance(client, opts.quote, opts.account, opts.amountIn, `Insufficient ${asset?.symbol ?? "quote"} balance.`);
      await ensureAllowance(opts, opts.quote, taxRouter as Address, opts.amountIn);
      await preflightContract(client, {
        account: opts.account,
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithQuote",
        args: [opts.token, opts.amountIn, minAmountOut],
      });
      opts.onProgress?.("Confirm buy in wallet…");
      const gas = await bufferedContractGas(client, {
        account: opts.account,
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithQuote",
        args: [opts.token, opts.amountIn, minAmountOut],
      });
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: taxRouter as Address,
        abi: taxRouterAbi,
        functionName: "buyWithQuote",
        args: [opts.token, opts.amountIn, minAmountOut],
        gas,
      });
      opts.onProgress?.("Waiting for X Layer confirmation…");
      await waitForSuccessfulReceipt(client, hash, "Trade");
      return hash;
    }
    await ensureBalance(client, opts.token, opts.account, opts.amountIn, "Insufficient token balance.");
    await ensureAllowance(opts, opts.token, taxRouter as Address, opts.amountIn);
    await preflightContract(client, {
      account: opts.account,
      address: taxRouter as Address,
      abi: taxRouterAbi,
      functionName: "sellForQuote",
      args: [opts.token, opts.amountIn, minAmountOut],
    });
    opts.onProgress?.("Confirm sell in wallet…");
    const gas = await bufferedContractGas(client, {
      account: opts.account,
      address: taxRouter as Address,
      abi: taxRouterAbi,
      functionName: "sellForQuote",
      args: [opts.token, opts.amountIn, minAmountOut],
    });
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: taxRouter as Address,
      abi: taxRouterAbi,
      functionName: "sellForQuote",
      args: [opts.token, opts.amountIn, minAmountOut],
      gas,
    });
    opts.onProgress?.("Waiting for X Layer confirmation…");
    await waitForSuccessfulReceipt(client, hash, "Trade");
    return hash;
  }

  if (opts.side === "buy") {
    if (opts.payWithOkb || asset?.kind === "okb") {
      opts.onProgress?.("Checking OKB balance…");
      const balance = await client.getBalance({ address: opts.account });
      if (balance < opts.amountIn) throw new Error("Insufficient OKB balance.");
      if (useHop) {
        const path = hopPath(opts.quote, opts.token, true);
        if (!path) throw new Error("No live OKB route for this quote.");
        const exactInputArgs = [{ path, recipient: opts.account, amountIn: opts.amountIn, amountOutMinimum: minAmountOut }] as const;
        await preflightContract(client, {
          account: opts.account,
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInput",
          args: exactInputArgs,
          value: opts.amountIn,
        });
        opts.onProgress?.("Confirm buy in wallet…");
        const gas = await bufferedContractGas(client, {
          account: opts.account,
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInput",
          args: exactInputArgs,
          value: opts.amountIn,
        });
        const hash = await opts.walletClient.writeContract({
          account: opts.account,
          chain: viemChainFor(opts.chainKey),
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInput",
          args: exactInputArgs,
          value: opts.amountIn,
          gas,
        });
        opts.onProgress?.("Waiting for X Layer confirmation…");
        await waitForSuccessfulReceipt(client, hash, "Trade");
        return hash;
      }
      const buyArgs = [
        {
          tokenIn: chain.wokb,
          tokenOut: opts.token,
          fee: POOL_FEE,
          recipient: opts.account,
          amountIn: opts.amountIn,
          amountOutMinimum: minAmountOut,
          sqrtPriceLimitX96: 0n,
        },
      ] as const;
      await preflightContract(client, {
        account: opts.account,
        address: chain.swapRouter02,
        abi: swapRouterAbi,
        functionName: "exactInputSingle",
        args: buyArgs,
        value: opts.amountIn,
      });
      opts.onProgress?.("Confirm buy in wallet…");
      const gas = await bufferedContractGas(client, {
        account: opts.account,
        address: chain.swapRouter02,
        abi: swapRouterAbi,
        functionName: "exactInputSingle",
        args: buyArgs,
        value: opts.amountIn,
      });
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: chain.swapRouter02,
        abi: swapRouterAbi,
        functionName: "exactInputSingle",
        args: buyArgs,
        value: opts.amountIn,
        gas,
      });
      opts.onProgress?.("Waiting for X Layer confirmation…");
      await waitForSuccessfulReceipt(client, hash, "Trade");
      return hash;
    }
    await ensureBalance(client, opts.quote, opts.account, opts.amountIn, `Insufficient ${asset?.symbol ?? "quote"} balance.`);
    await ensureAllowance(opts, opts.quote, chain.swapRouter02, opts.amountIn);
    const quoteBuyArgs = [
      {
        tokenIn: opts.quote,
        tokenOut: opts.token,
        fee: POOL_FEE,
        recipient: opts.account,
        amountIn: opts.amountIn,
        amountOutMinimum: minAmountOut,
        sqrtPriceLimitX96: 0n,
      },
    ] as const;
    await preflightContract(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "exactInputSingle",
      args: quoteBuyArgs,
    });
    opts.onProgress?.("Confirm buy in wallet…");
    const gas = await bufferedContractGas(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "exactInputSingle",
      args: quoteBuyArgs,
    });
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "exactInputSingle",
      args: quoteBuyArgs,
      gas,
    });
    opts.onProgress?.("Waiting for X Layer confirmation…");
    await waitForSuccessfulReceipt(client, hash, "Trade");
    return hash;
  }

  await ensureBalance(client, opts.token, opts.account, opts.amountIn, "Insufficient token balance.");
  await ensureAllowance(opts, opts.token, chain.swapRouter02, opts.amountIn);
  if (useHop) {
    const path = hopPath(opts.quote, opts.token, false);
    if (!path) throw new Error("No live OKB route for this quote.");
    // Multi-hop sell ends in WOKB; route to SwapRouter02 and unwrapWETH9 so the seller receives native OKB.
    const sellHopMulticallArgs = [
      [
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "exactInput",
          args: [{ path, recipient: ADDRESS_THIS, amountIn: opts.amountIn, amountOutMinimum: minAmountOut }],
        }),
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "unwrapWETH9",
          args: [minAmountOut, opts.account],
        }),
      ],
    ] as const;
    await preflightContract(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: sellHopMulticallArgs,
    });
    opts.onProgress?.("Confirm sell in wallet…");
    const gas = await bufferedContractGas(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: sellHopMulticallArgs,
    });
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: sellHopMulticallArgs,
      gas,
    });
    opts.onProgress?.("Waiting for X Layer confirmation…");
    await waitForSuccessfulReceipt(client, hash, "Trade");
    return hash;
  }
  if (asset?.kind === "okb" || opts.payWithOkb) {
    const multicallArgs = [
      [
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "exactInputSingle",
          args: [
            {
              tokenIn: opts.token,
              tokenOut: chain.wokb,
              fee: POOL_FEE,
              recipient: ADDRESS_THIS,
              amountIn: opts.amountIn,
              amountOutMinimum: minAmountOut,
              sqrtPriceLimitX96: 0n,
            },
          ],
        }),
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "unwrapWETH9",
          args: [minAmountOut, opts.account],
        }),
      ],
    ] as const;
    await preflightContract(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: multicallArgs,
    });
    opts.onProgress?.("Confirm sell in wallet…");
    const gas = await bufferedContractGas(client, {
      account: opts.account,
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: multicallArgs,
    });
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: multicallArgs,
      gas,
    });
    opts.onProgress?.("Waiting for X Layer confirmation…");
    await waitForSuccessfulReceipt(client, hash, "Trade");
    return hash;
  }
  const sellQuoteArgs = [
    {
      tokenIn: opts.token,
      tokenOut: opts.quote,
      fee: POOL_FEE,
      recipient: opts.account,
      amountIn: opts.amountIn,
      amountOutMinimum: minAmountOut,
      sqrtPriceLimitX96: 0n,
    },
  ] as const;
  await preflightContract(client, {
    account: opts.account,
    address: chain.swapRouter02,
    abi: swapRouterAbi,
    functionName: "exactInputSingle",
    args: sellQuoteArgs,
  });
  opts.onProgress?.("Confirm sell in wallet…");
  const gas = await bufferedContractGas(client, {
    account: opts.account,
    address: chain.swapRouter02,
    abi: swapRouterAbi,
    functionName: "exactInputSingle",
    args: sellQuoteArgs,
  });
  const hash = await opts.walletClient.writeContract({
    account: opts.account,
    chain: viemChainFor(opts.chainKey),
    address: chain.swapRouter02,
    abi: swapRouterAbi,
    functionName: "exactInputSingle",
    args: sellQuoteArgs,
    gas,
  });
  opts.onProgress?.("Waiting for X Layer confirmation…");
  await waitForSuccessfulReceipt(client, hash, "Trade");
  return hash;
}

async function ensureBalance(
  client: ReturnType<typeof getPublicClient>,
  token: Address,
  account: Address,
  amount: bigint,
  errorMessage: string,
) {
  const bal = (await client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account],
  })) as bigint;
  if (bal < amount) throw new Error(errorMessage);
}

async function ensureAllowance(
  opts: { chainKey: ChainKey; walletClient: WalletClient; account: Address; onProgress?: (message: string) => void },
  token: Address,
  spender: Address,
  amount: bigint,
) {
  const client = getPublicClient(opts.chainKey);
  const current = (await client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [opts.account, spender],
  })) as bigint;
  if (current >= amount) return;
  if (current > 0n) {
    // Reset non-zero allowance to 0 first so USDT-style ERC-20s do not revert on approve(spender, amount).
    opts.onProgress?.("Reset token approval in wallet…");
    const resetGas = await bufferedContractGas(client, {
      account: opts.account,
      address: token,
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, 0n],
    });
    const resetHash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: token,
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, 0n],
      gas: resetGas,
    });
    opts.onProgress?.("Waiting for approval reset…");
    await waitForSuccessfulReceipt(client, resetHash, "Approval reset");
  }
  opts.onProgress?.("Approve token in wallet…");
  const approveGas = await bufferedContractGas(client, {
    account: opts.account,
    address: token,
    abi: erc20Abi,
    functionName: "approve",
    args: [spender, amount],
  });
  const hash = await opts.walletClient.writeContract({
    account: opts.account,
    chain: viemChainFor(opts.chainKey),
    address: token,
    abi: erc20Abi,
    functionName: "approve",
    args: [spender, amount],
    gas: approveGas,
  });
  opts.onProgress?.("Waiting for approval confirmation…");
  await waitForSuccessfulReceipt(client, hash, "Approval");
}
