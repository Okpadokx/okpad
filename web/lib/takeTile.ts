import { parseEventLogs, type Address, type Hex, type WalletClient } from "viem";
import { burnMapAbi } from "./burnMap";
import { BURN_MAP_ADDRESS } from "./burnMapConfig";
import { viemChainFor } from "./chains";
import { isGuardRefusal, isRevertError, READ_TIMEOUT_MS, withTimeout } from "./formErrors";
import { bufferedContractGas } from "./gasBuffer";
import { waitForSuccessfulReceipt } from "./receipts";
import { getPublicClient } from "./rpc";
import { raisedMinOut } from "./trade";
import { NO_GAS_MESSAGE, priceMovedAway, tradeErrorMessage, type TradeStage } from "./tradeChecks";
import { guarded, independentClient } from "./txGuard";

/** The contract refuses the transaction when it is confirmed later than this. */
const DEADLINE_S = 10 * 60;
export const FEWER_COINS_CODE = "FEWER_COINS";

export type TakeStep = { stage: TradeStage; message: string; txHash?: Hex; detail?: string };

/**
 * Takes one tile. The contract itself is asked what it would burn, past OKPad's server, and that answer
 * can only raise the least the person accepts. `price` is the tile price on the screen when they pressed.
 */
export async function executeTake(opts: {
  walletClient: WalletClient;
  account: Address;
  tile: number;
  coin: Address;
  symbol: string;
  price: bigint;
  value: bigint;
  minCoinsOut: bigint;
  shownOut: bigint;
  slippageBps: number;
  onStep: (step: TakeStep) => void;
}): Promise<{ hash: Hex; burned: bigint | null; nextPrice: bigint | null }> {
  if (!BURN_MAP_ADDRESS) throw new Error("The Burn Map is not live.");
  const { account, tile, coin, value, price } = opts;
  const client = getPublicClient("mainnet");
  const direct = independentClient(opts.walletClient);
  const call = (minCoinsOut: bigint) =>
    ({
      account,
      address: BURN_MAP_ADDRESS!,
      abi: burnMapAbi,
      functionName: "take",
      args: [tile, coin, price, minCoinsOut, BigInt(Math.floor(Date.now() / 1000) + DEADLINE_S)],
      value,
    }) as const;
  const quotedAt = Date.now();
  const { result: wouldBurn } = await withTimeout(direct.simulateContract(call(1n)), READ_TIMEOUT_MS);
  if (priceMovedAway(opts.shownOut, wouldBurn, opts.slippageBps)) throw new Error(FEWER_COINS_CODE);
  const minCoinsOut = raisedMinOut(opts.minCoinsOut, wouldBurn, opts.slippageBps);
  const request = call(minCoinsOut);
  const [gas, gasPrice, okb] = await withTimeout(
    Promise.all([bufferedContractGas(client, request), client.getGasPrice().catch(() => 0n), client.getBalance({ address: account }).catch(() => null)]),
    READ_TIMEOUT_MS,
  );
  if (okb !== null && gas !== undefined && okb < value + gas * gasPrice) throw new Error(NO_GAS_MESSAGE);
  const hash = await guarded(
    { walletClient: opts.walletClient, account, onConfirm: (detail) => opts.onStep({ stage: "sign", message: "Confirm in your wallet.", detail }) },
    { kind: "take-tile", tile, coin, symbol: opts.symbol, maxPrice: price, minCoinsOut, value, quotedAt },
  ).writeContract({ ...request, chain: viemChainFor("mainnet"), gas });
  opts.onStep({ stage: "sent", message: "Sent. Waiting for X Layer to confirm.", txHash: hash });
  const receipt = await waitForSuccessfulReceipt(client, hash, "Capture");
  const [taken] = parseEventLogs({ abi: burnMapAbi, eventName: "TileTaken", logs: receipt.logs.filter((log) => log.address.toLowerCase() === BURN_MAP_ADDRESS!.toLowerCase()) });
  return { hash: receipt.transactionHash ?? hash, burned: taken?.args.burned ?? null, nextPrice: taken?.args.nextPrice ?? null };
}

/** Plain words for a capture that didn't happen: what happened to the money, then what to do. */
export function takeErrorMessage(err: unknown, ctx: { tile: string; symbol: string; stage: TradeStage }): string {
  if (isGuardRefusal(err)) return err.message;
  const text = allText(err);
  const nothing = "Nothing was spent.";
  if (isRevertError(err)) return `${ctx.tile} was not taken, most often because someone took it first. ${nothing} You only paid the network fee. Check the new price and try again.`;
  if (ctx.stage !== "sent") {
    if (/PriceMoved|PriceTooLow/.test(text)) return `Someone took ${ctx.tile} a moment ago, so it costs more now. ${nothing} Check the new price.`;
    if (/TooFewCoins/.test(text) || text.includes(FEWER_COINS_CODE)) return `The price of ${ctx.symbol} moved, so fewer coins would be burned. ${nothing} Check the new number and try again.`;
    if (/PoolCannotFill|\bSPL\b/.test(text)) return `The pool of ${ctx.symbol} has too few coins left for this much OKB. ${nothing} Spend less.`;
    if (/UnsupportedPair/.test(text)) return `${ctx.symbol} is not paired with OKB, so it can't take tiles yet. ${nothing}`;
    if (/UnknownCoin/.test(text)) return `${ctx.symbol} was not launched on OKPad, so it can't take tiles. ${nothing}`;
    if (/\bExpired\b/.test(text)) return `The time limit ran out. ${nothing} Check that your device's clock is right, then try again.`;
  }
  return tradeErrorMessage(err, { side: "buy", symbol: ctx.symbol, payout: "OKB", stage: ctx.stage })
    .replace(/^The buy didn't go through\. Nothing was bought\./, `${ctx.tile} was not taken. ${nothing}`)
    .replace(/^You cancelled the buy in your wallet\. Nothing was bought\./, `You cancelled in your wallet. ${nothing}`)
    .replace("Nothing was bought.", nothing);
}

export function allText(err: unknown): string {
  let text = "";
  let at: unknown = err;
  for (let depth = 0; at && depth < 8; depth += 1) {
    const row = at as { message?: unknown; data?: { errorName?: unknown }; cause?: unknown };
    text += ` ${String(row.message ?? "")} ${String(row.data?.errorName ?? "")}`;
    at = row.cause;
  }
  return text;
}
