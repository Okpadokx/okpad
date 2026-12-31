import { keccak256, parseEventLogs, type Address, type Hex, type WalletClient } from "viem";
import { burnMapAbi } from "./burnMap";
import { BURN_MAP_ADDRESS, BURN_MAP_COMMAND_ADDRESS } from "./burnMapConfig";
import { viemChainFor } from "./chains";
import { isGuardRefusal, isRevertError, READ_TIMEOUT_MS, withTimeout } from "./formErrors";
import { bufferedContractGas } from "./gasBuffer";
import { waitForSuccessfulReceipt } from "./receipts";
import { getPublicClient } from "./rpc";
import { allText, type TakeStep } from "./takeTile";
import { NO_GAS_MESSAGE, tradeErrorMessage, type TradeStage } from "./tradeChecks";
import { guarded, independentClient, type ChestIntent } from "./txGuard";
import { warChestAbi, type ChestRow } from "./warChest";
import { type SignedOrder } from "./chestOrder";

/** What a person can do with a war chest. The commander's public key goes along, never the secret one. */
export type ChestAction =
  | { kind: "open"; coin: Address; symbol: string; publicKey: Hex; keyHash: Hex; maxPerTile: bigint; value: bigint }
  | { kind: "fund"; chest: bigint; coin: Address; opener: Address; value: bigint }
  | { kind: "withdraw"; chest: bigint; amount: bigint }
  | { kind: "commander"; chest: bigint; publicKey: Hex; keyHash: Hex; maxPerTile: bigint }
  | { kind: "submit"; order: SignedOrder; coin: Address };

/** The call for the wallet, and next to it what the guard is told the person asked for. */
export function chestCall(action: ChestAction): { functionName: "open" | "fund" | "withdraw" | "setCommander" | "execute"; args: readonly unknown[]; value: bigint; intent: ChestIntent } {
  switch (action.kind) {
    case "open": {
      const { coin, symbol, publicKey, keyHash, maxPerTile, value } = action;
      return { functionName: "open", args: [coin, publicKey, maxPerTile], value, intent: { kind: "open-chest", coin, symbol, keyHash, maxPerTile, value } };
    }
    case "fund": {
      const { chest, coin, opener, value } = action;
      return { functionName: "fund", args: [chest], value, intent: { kind: "fund-chest", chest, coin, opener, value } };
    }
    case "withdraw":
      return { functionName: "withdraw", args: [action.chest, action.amount], value: 0n, intent: { kind: "withdraw-chest", chest: action.chest, amount: action.amount } };
    case "commander": {
      const { chest, publicKey, keyHash, maxPerTile } = action;
      return { functionName: "setCommander", args: [chest, publicKey, maxPerTile], value: 0n, intent: { kind: "set-commander", chest, keyHash, maxPerTile } };
    }
    case "submit": {
      const { chest, tile, spend, minCoinsOut, nonce, deadline, publicKey, signature } = action.order;
      return {
        functionName: "execute", args: [chest, tile, spend, minCoinsOut, deadline, publicKey, signature], value: 0n,
        intent: { kind: "submit-order", chest, coin: action.coin, tile, spend, minCoinsOut, nonce, deadline, keyHash: keccak256(publicKey), signature },
      };
    }
  }
}

/** Tries the call on X Layer first, so a call that can't work costs nothing, then asks the wallet through the guard. */
export async function executeChest(opts: { walletClient: WalletClient; account: Address; action: ChestAction; onStep: (step: TakeStep) => void }): Promise<{ hash: Hex; chest: bigint | null; burned: bigint | null }> {
  if (!BURN_MAP_COMMAND_ADDRESS) throw new Error("War chests are not live.");
  const { account, action } = opts;
  const { functionName, args, value, intent } = chestCall(action);
  const client = getPublicClient("mainnet");
  const request = { account, address: BURN_MAP_COMMAND_ADDRESS, abi: warChestAbi, functionName, args, value };
  await withTimeout(independentClient(opts.walletClient).simulateContract(request as never), READ_TIMEOUT_MS);
  const [gas, gasPrice, okb] = await withTimeout(
    Promise.all([bufferedContractGas(client, request), client.getGasPrice().catch(() => 0n), client.getBalance({ address: account }).catch(() => null)]),
    READ_TIMEOUT_MS,
  );
  if (okb !== null && gas !== undefined && okb < value + gas * gasPrice) throw new Error(NO_GAS_MESSAGE);
  const hash = await guarded(
    { walletClient: opts.walletClient, account, onConfirm: (detail) => opts.onStep({ stage: "sign", message: "Confirm in your wallet.", detail }) },
    intent,
  ).writeContract({ ...request, chain: viemChainFor("mainnet"), gas });
  opts.onStep({ stage: "sent", message: "Sent. Waiting for X Layer to confirm.", txHash: hash });
  const receipt = await waitForSuccessfulReceipt(client, hash, "War chest transaction");
  const logs = parseEventLogs({ abi: warChestAbi, logs: receipt.logs.filter((log) => log.address.toLowerCase() === BURN_MAP_COMMAND_ADDRESS!.toLowerCase()) });
  const opened = logs.find((log) => log.eventName === "ChestOpened");
  const ran = logs.find((log) => log.eventName === "OrderExecuted");
  return { hash: receipt.transactionHash ?? hash, chest: opened?.args.id ?? null, burned: ran?.args.burned ?? null };
}

/** The chest, the tile's price and X Layer's time, read right now. */
export async function readForOrder(chest: bigint, tile: number): Promise<{ chest: ChestRow; price: bigint; seconds: number }> {
  if (!BURN_MAP_ADDRESS || !BURN_MAP_COMMAND_ADDRESS) throw new Error("War chests are not live.");
  const client = getPublicClient("mainnet");
  const [row, price, block] = await withTimeout(
    Promise.all([
      client.readContract({ address: BURN_MAP_COMMAND_ADDRESS, abi: warChestAbi, functionName: "chest", args: [chest] }),
      client.readContract({ address: BURN_MAP_ADDRESS, abi: burnMapAbi, functionName: "priceOf", args: [tile] }),
      client.getBlock(),
    ]),
    READ_TIMEOUT_MS,
  );
  return { chest: row as ChestRow, price: price as bigint, seconds: Number(block.timestamp) };
}

const DID = { open: "The war chest was not opened.", fund: "No OKB was added.", withdraw: "Nothing was withdrawn.", commander: "The commander was not changed.", submit: "The order did not run." } as const;

/** Plain words for something that didn't happen: what happened to the money, then what to do. */
export function chestErrorMessage(err: unknown, ctx: { kind: ChestAction["kind"]; stage: TradeStage; symbol?: string }): string {
  if (isGuardRefusal(err)) return err.message;
  const did = DID[ctx.kind];
  const symbol = ctx.symbol || "the coin";
  if (isRevertError(err)) {
    return ctx.kind === "submit"
      ? `${did} Most often someone took the tile first or the price moved. The war chest spent nothing. You only paid the network fee.`
      : `${did} You only paid the network fee. Reload the page and try again.`;
  }
  const text = allText(err);
  if (ctx.stage !== "sent") {
    const why: [RegExp, string][] = [
      [/\bOrderExpired\b|\bExpired\b/, "Its time ran out. Ask the commander for a new one."],
      [/\bPriceMoved\b|\bPriceTooLow\b/, "Someone took the tile first, so it costs more than this order spends."],
      [/\bTooFewCoins\b/, `The price of ${symbol} moved, so it would burn fewer coins than the commander asked for. It needs a new order.`],
      [/\bPoolCannotFill\b|\bSPL\b/, `The pool of ${symbol} has too few coins left for this much OKB.`],
      [/\bBadSignature\b/, "X Layer did not accept the signature. The order was changed, used already, or signed for something else."],
      [/\bWrongKey\b/, "It was signed with a key that is not this war chest's commander key."],
      [/\bAboveSpendLimit\b/, "It is more than this war chest allows per order."],
      [/\bNotEnoughOkb\b/, "The war chest holds less OKB than that."],
      [/\bOnlyOpener\b/, "Only the wallet that opened this war chest can do this."],
      [/\bUnknownChest\b/, "There is no war chest with this number."],
      [/\bUnsupportedCoin\b|\bUnknownCoin\b|\bUnsupportedPair\b/, `${symbol} can't play on the Burn Map. It has to be launched on OKPad and paired with OKB.`],
      [/\bPaymentFailed\b/, "Your wallet is a contract that refuses OKB, so the war chest can't pay it."],
    ];
    const found = why.find(([pattern]) => pattern.test(text));
    if (found) return `${did} ${found[1]}`;
  }
  return tradeErrorMessage(err, { side: "buy", symbol, payout: "OKB", stage: ctx.stage })
    .replace(/^The buy didn't go through\. Nothing was bought\./, did)
    .replace(/^You cancelled the buy in your wallet\. Nothing was bought\./, `You cancelled in your wallet. ${did}`)
    .replace("Nothing was bought.", did);
}
