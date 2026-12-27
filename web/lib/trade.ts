import { encodePacked, type Address, type WalletClient } from "viem";
import { CHAINS, viemChainFor, type ChainKey } from "./chains";
import { POOL_FEE, TAX_ROUTER_ADDRESS } from "./config";
import { erc20Abi, quoterPathAbi, swapRouterAbi, taxRouterAbi, wokbAbi } from "./abi";
import { getPublicClient, quoteSwap } from "./rpc";
import { quoteByAddress } from "./quotes";
import { preflightContract } from "./preflight";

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

export async function quoteTrade(opts: {
  chainKey: ChainKey;
  token: Address;
  quote: Address;
  side: "buy" | "sell";
  payWithOkb: boolean;
  amountIn: bigint;
}): Promise<bigint> {
  const chain = CHAINS[opts.chainKey];
  if (!chain.quoterV2 || opts.amountIn <= 0n) return 0n;
  const asset = quoteByAddress(opts.quote);
  const useHop = Boolean(opts.payWithOkb && asset && asset.kind !== "okb");
  if (!useHop) {
    const tokenIn = opts.side === "buy" ? opts.quote : opts.token;
    const tokenOut = opts.side === "buy" ? opts.token : opts.quote;
    if (asset?.kind === "okb") {
      const wokb = chain.wokb!;
      return quoteSwap(opts.chainKey, opts.side === "buy" ? wokb : opts.token, opts.side === "buy" ? opts.token : wokb, opts.amountIn);
    }
    return quoteSwap(opts.chainKey, tokenIn, tokenOut, opts.amountIn);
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
  quote: Address;
  extraTaxBps: number;
  side: "buy" | "sell";
  payWithOkb: boolean;
  amountIn: bigint;
  minOut: bigint;
}): Promise<void> {
  const chain = CHAINS[opts.chainKey];
  if (!chain.swapRouter02 || !chain.wokb) throw new Error("Uniswap V3 is available on X Layer Mainnet 196.");
  const client = getPublicClient(opts.chainKey);
  const asset = quoteByAddress(opts.quote);
  const taxed = opts.extraTaxBps > 0 && Boolean(TAX_ROUTER_ADDRESS);
  const useHop = Boolean(opts.payWithOkb && asset && asset.kind !== "okb");

  if (taxed && !useHop) {
    if (opts.side === "buy" && asset?.kind === "okb") {
      await preflightContract(client, {
        account: opts.account,
        address: TAX_ROUTER_ADDRESS as Address,
        abi: taxRouterAbi,
        functionName: "buyWithOkb",
        args: [opts.token, opts.minOut > 0n ? opts.minOut : 1n],
        value: opts.amountIn,
      });
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: TAX_ROUTER_ADDRESS as Address,
        abi: taxRouterAbi,
        functionName: "buyWithOkb",
        args: [opts.token, opts.minOut > 0n ? opts.minOut : 1n],
        value: opts.amountIn,
      });
      await client.waitForTransactionReceipt({ hash });
      return;
    }
    if (opts.side === "buy") {
      await approve(opts, opts.quote, TAX_ROUTER_ADDRESS as Address, opts.amountIn);
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: TAX_ROUTER_ADDRESS as Address,
        abi: taxRouterAbi,
        functionName: "buyWithQuote",
        args: [opts.token, opts.amountIn, opts.minOut > 0n ? opts.minOut : 1n],
      });
      await client.waitForTransactionReceipt({ hash });
      return;
    }
    await approve(opts, opts.token, TAX_ROUTER_ADDRESS as Address, opts.amountIn);
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: TAX_ROUTER_ADDRESS as Address,
      abi: taxRouterAbi,
      functionName: "sellForQuote",
      args: [opts.token, opts.amountIn, opts.minOut > 0n ? opts.minOut : 1n],
    });
    await client.waitForTransactionReceipt({ hash });
    return;
  }

  if (opts.side === "buy") {
    if (opts.payWithOkb || asset?.kind === "okb") {
      const depositHash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: chain.wokb,
        abi: wokbAbi,
        functionName: "deposit",
        value: opts.amountIn,
      });
      await client.waitForTransactionReceipt({ hash: depositHash });
      await approve(opts, chain.wokb, chain.swapRouter02, opts.amountIn);
      if (useHop) {
        const path = hopPath(opts.quote, opts.token, true);
        if (!path) throw new Error("No live OKB route for this quote.");
        const hash = await opts.walletClient.writeContract({
          account: opts.account,
          chain: viemChainFor(opts.chainKey),
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInput",
          args: [{ path, recipient: opts.account, amountIn: opts.amountIn, amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n }],
        });
        await client.waitForTransactionReceipt({ hash });
        return;
      }
      const hash = await opts.walletClient.writeContract({
        account: opts.account,
        chain: viemChainFor(opts.chainKey),
        address: chain.swapRouter02,
        abi: swapRouterAbi,
        functionName: "exactInputSingle",
        args: [{
          tokenIn: chain.wokb,
          tokenOut: opts.token,
          fee: POOL_FEE,
          recipient: opts.account,
          amountIn: opts.amountIn,
          amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n,
          sqrtPriceLimitX96: 0n,
        }],
      });
      await client.waitForTransactionReceipt({ hash });
      return;
    }
    await approve(opts, opts.quote, chain.swapRouter02, opts.amountIn);
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "exactInputSingle",
      args: [{
        tokenIn: opts.quote,
        tokenOut: opts.token,
        fee: POOL_FEE,
        recipient: opts.account,
        amountIn: opts.amountIn,
        amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n,
        sqrtPriceLimitX96: 0n,
      }],
    });
    await client.waitForTransactionReceipt({ hash });
    return;
  }

  await approve(opts, opts.token, chain.swapRouter02, opts.amountIn);
  if (useHop) {
    const path = hopPath(opts.quote, opts.token, false);
    if (!path) throw new Error("No live OKB route for this quote.");
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "exactInput",
      args: [{ path, recipient: opts.account, amountIn: opts.amountIn, amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n }],
    });
    await client.waitForTransactionReceipt({ hash });
    return;
  }
  if (asset?.kind === "okb" || opts.payWithOkb) {
    const { encodeFunctionData } = await import("viem");
    const hash = await opts.walletClient.writeContract({
      account: opts.account,
      chain: viemChainFor(opts.chainKey),
      address: chain.swapRouter02,
      abi: swapRouterAbi,
      functionName: "multicall",
      args: [[
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "exactInputSingle",
          args: [{
            tokenIn: opts.token,
            tokenOut: chain.wokb,
            fee: POOL_FEE,
            recipient: ADDRESS_THIS,
            amountIn: opts.amountIn,
            amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n,
            sqrtPriceLimitX96: 0n,
          }],
        }),
        encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "unwrapWETH9",
          args: [opts.minOut > 0n ? opts.minOut : 1n, opts.account],
        }),
      ]],
    });
    await client.waitForTransactionReceipt({ hash });
    return;
  }
  const hash = await opts.walletClient.writeContract({
    account: opts.account,
    chain: viemChainFor(opts.chainKey),
    address: chain.swapRouter02,
    abi: swapRouterAbi,
    functionName: "exactInputSingle",
    args: [{
      tokenIn: opts.token,
      tokenOut: opts.quote,
      fee: POOL_FEE,
      recipient: opts.account,
      amountIn: opts.amountIn,
      amountOutMinimum: opts.minOut > 0n ? opts.minOut : 1n,
      sqrtPriceLimitX96: 0n,
    }],
  });
  await client.waitForTransactionReceipt({ hash });
}

async function approve(
  opts: { chainKey: ChainKey; walletClient: WalletClient; account: Address },
  token: Address,
  spender: Address,
  amount: bigint,
) {
  const client = getPublicClient(opts.chainKey);
  const hash = await opts.walletClient.writeContract({
    account: opts.account,
    chain: viemChainFor(opts.chainKey),
    address: token,
    abi: erc20Abi,
    functionName: "approve",
    args: [spender, amount],
  });
  await client.waitForTransactionReceipt({ hash });
}
