import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeFunctionData, encodeAbiParameters, pad, toEventSelector } from "viem";
import { swapRouterAbi, taxRouterAbi } from "../abi.ts";
import { SENT_NOT_CONFIRMED_MESSAGE, validateLaunchForm } from "../formErrors.ts";
import {
  GAS_RESERVE_OKB,
  balanceProblem,
  floorUnits,
  maxOkbSpend,
  pointForComma,
  priceMovedAway,
  readAmount,
  tradeDoneMessage,
  tradeErrorMessage,
} from "../tradeChecks.ts";
import { TAXED_SELL_TOPIC, TRANSFER_TOPIC, WITHDRAWAL_TOPIC, readTradeResult } from "../tradeReceipt.ts";
import { hasSavedSignIn } from "../walletRestore.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { assertPoolCanPay, quoteTrade, tradeCall } = await import("../trade.ts");
const { QUOTE_ASSETS } = await import("../quotes.ts");
const { earlyBuyersFrom } = await import("../creatorHoldings.ts");

const addr = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
const E = 10n ** 18n;
const amount = (raw: string, side: "buy" | "sell" = "buy", decimals = 18) => readAmount(raw, side, decimals, side === "buy" ? "OKB" : "CAT");
const value = (raw: string, side: "buy" | "sell" = "buy", decimals = 18) => {
  const read = amount(raw, side, decimals);
  return read.ok ? read.value : read.message;
};

test("commas are read the way they were meant, and never guessed", () => {
  assert.equal(value("0,5"), E / 2n);
  assert.equal(value("0,100"), E / 10n);
  assert.equal(value("1,25"), (E * 5n) / 4n);
  assert.equal(value("1,234.5"), 12345n * (E / 10n));
  assert.equal(value("1.234,5"), 12345n * (E / 10n));
  assert.equal(value("12,345,678", "sell"), 12345678n * E);
  assert.equal(value("1,000"), "Did you mean 1000 or 1.000? Write it without the comma.");
  assert.equal(value("1,2,3"), "Write the amount with numbers and one point, for example 1234.5.");
});

test("a first buy of 1,000 is asked about, never read as 1", () => {
  assert.equal(pointForComma("0,5"), "0.5");
  assert.equal(pointForComma("1,234.5"), "1234.5");
  assert.equal(pointForComma("1,000"), "1,000");
  const form = { name: "Cat", symbol: "CAT", image: "", description: "", twitter: "", telegram: "", website: "", feeRecipient: "", holderDividends: false, devBuy: "1,000", quote: { kind: "usdc", symbol: "USDC", decimals: 6 } };
  assert.match(validateLaunchForm(form).devBuy ?? "", /without a comma/);
  const field = readFileSync(new URL("../../components/launch/StepMarket.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(field, /replace\(",", "\."\)/);
});

test("every bad amount says what to change", () => {
  assert.equal(value(""), "Enter how much OKB you want to spend.");
  assert.equal(value("  ", "sell"), "Enter how much CAT you want to sell.");
  assert.equal(value("0"), "Enter an amount greater than 0.");
  assert.equal(value("-1"), "Enter an amount greater than 0.");
  assert.equal(value("abc"), "Use numbers only, for example 0.1.");
  assert.equal(value("1e5"), "Use numbers only, for example 0.1.");
  assert.equal(value("0.1234567", "buy", 6), "OKB amounts can have at most 6 decimal places.");
  assert.equal(value("2000000"), "That amount is too large. Enter a smaller one.");
  assert.equal(value(".5"), E / 2n);
  assert.equal(value("5."), 5n * E);
});

const wallet = { okb: E, quote: 5_000_000n, token: 100n * E };
const pair = { symbol: "CAT", quoteSymbol: "USDC", quoteDecimals: 6 };

test("a buy leaves OKB for the network fee", () => {
  const buy = (v: bigint, okb: bigint | null = E) => balanceProblem({ side: "buy", value: v, native: true, wallet: { ...wallet, okb }, ...pair });
  assert.equal(buy(E / 2n), null);
  assert.equal(buy(E - GAS_RESERVE_OKB), null);
  assert.equal(buy(E), "Leave a little OKB for the network fee. The most you can spend is 0.9995 OKB.");
  assert.equal(buy(2n * E), "You have 1 OKB. Enter less, or add more OKB to this wallet.");
  assert.match(buy(1n, 0n) ?? "", /no OKB on X Layer/);
  assert.match(buy(1n, 1n) ?? "", /only has enough OKB for network fees/);
  assert.equal(buy(2n * E, null), null, "an unread balance never blocks a trade");
  assert.equal(maxOkbSpend(GAS_RESERVE_OKB - 1n), 0n);
});

test("pair tokens and sells are checked against their own balance, then OKB for the fee", () => {
  const usdc = (v: bigint, over = {}) => balanceProblem({ side: "buy", value: v, native: false, wallet: { ...wallet, ...over }, ...pair });
  assert.equal(usdc(5_000_000n), null);
  assert.equal(usdc(5_000_001n), "You have 5 USDC. Enter less, or add more to this wallet.");
  assert.equal(usdc(1n, { quote: 0n }), "This wallet has no USDC on X Layer. Add some, then try again.");
  assert.match(usdc(1n, { okb: 0n }) ?? "", /little OKB in this wallet to pay the network fee/);
  const sell = (v: bigint, over = {}) => balanceProblem({ side: "sell", value: v, native: true, wallet: { ...wallet, ...over }, ...pair });
  assert.equal(sell(100n * E), null, "selling everything is allowed");
  assert.equal(sell(100n * E + 1n), "You hold 100 CAT. Enter that much or less.");
  assert.equal(sell(1n, { token: 0n }), "This wallet doesn't hold any CAT, so there is nothing to sell.");
});

test("shown maximums are cut, never rounded up", () => {
  assert.equal(floorUnits(1_999_999_999_999_999_999n, 18, 4), "1.9999");
  assert.equal(floorUnits(123n, 18, 4), "0.000000000000000123");
  assert.equal(floorUnits(1_234_567n, 6, 6), "1.234567");
  assert.equal(floorUnits(0n, 18), "0");
});

const buying = { side: "buy", symbol: "CAT", payout: "OKB" } as const;
const selling = { side: "sell", symbol: "CAT", payout: "OKB" } as const;

test("each failure says what happened to the money and what to do", () => {
  const rejected = Object.assign(new Error("outer"), { cause: Object.assign(new Error("User rejected the request."), { code: 4001 }) });
  assert.equal(tradeErrorMessage(rejected, { ...buying, stage: "sign" }), "You cancelled the buy in your wallet. Nothing was bought.");
  assert.equal(tradeErrorMessage(rejected, { ...selling, stage: "approve" }), "You cancelled the approval in your wallet. Nothing was sold.");
  assert.match(tradeErrorMessage(rejected, { ...selling, stage: "sign", approved: true }), /approved CAT but cancelled the sell\. Nothing was sold\. Next time there is only one step/);
  assert.match(tradeErrorMessage(rejected, { ...buying, stage: "switch" }), /stayed on another network/);
  assert.match(tradeErrorMessage(Object.assign(new Error("Request of type already pending"), { code: -32002 }), { ...buying, stage: "sign" }), /already has a request open/);
  assert.match(tradeErrorMessage(new Error("Too little received"), { ...selling, stage: "check" }), /price moved.*Nothing was sold/);
  assert.match(tradeErrorMessage(new Error("STF"), { ...selling, stage: "check" }), /approval didn't come through/);
  assert.match(tradeErrorMessage(new Error("POOL_EMPTY"), { ...selling, stage: "check" }), /enough OKB left to buy that much CAT/);
  assert.match(tradeErrorMessage(new Error("insufficient funds for gas * price + value"), { ...selling, stage: "sign" }), /pay the network fee/);
  assert.match(tradeErrorMessage(new Error("Trade failed on X Layer (transaction reverted)."), { ...buying, stage: "sent" }), /failed on X Layer.*Nothing was bought\. You only paid the network fee/);
  assert.match(tradeErrorMessage(new Error('The contract function "exactInputSingle" reverted.'), { ...buying, stage: "check" }), /^The buy didn't go through\. Nothing was bought/);
});

test("a trade that was sent never invites a second try", () => {
  for (const err of [new Error("Timed out while waiting for transaction"), new Error("fetch failed"), new Error("anything")]) {
    assert.equal(tradeErrorMessage(err, { ...buying, stage: "sent" }), SENT_NOT_CONFIRMED_MESSAGE);
  }
});

test("a worse price than the one on screen stops the trade, a better one doesn't", () => {
  assert.equal(priceMovedAway(1000n, 990n, 100), false);
  assert.equal(priceMovedAway(1000n, 989n, 100), true);
  assert.equal(priceMovedAway(1000n, 2000n, 100), false);
  assert.equal(priceMovedAway(0n, 5n, 100), false);
});

test("a sell the pool can only part fill is refused", () => {
  assert.throws(() => assertPoolCanPay(0n, 5n * 10n ** 25n), /POOL_EMPTY/);
  assert.throws(() => assertPoolCanPay(9n, 4295128740n), /POOL_EMPTY/);
  assert.throws(() => assertPoolCanPay(9n, 1461446703485210103287273052203988822378723970341n), /POOL_EMPTY/);
  assert.doesNotThrow(() => assertPoolCanPay(9n, 5n * 10n ** 25n));
});

test("a route through several pools is refused when any of them runs out", async () => {
  const pair = QUOTE_ASSETS.find((q) => q.id === "wTSLAx")!;
  const [fine, empty] = [5n * 10n ** 25n, 4295128740n];
  const quote = (side: "buy" | "sell", after: bigint[]) =>
    quoteTrade({ chainKey: "mainnet", token: addr(2), factory: undefined, quote: pair.address, side, payWithOkb: true, amountIn: E, client: { simulateContract: async () => ({ result: [9n, after, [], 0n] }) } as never });
  assert.equal(await quote("buy", [fine, fine, fine]), 9n);
  assert.equal(await quote("sell", [fine, fine, fine]), 9n);
  await assert.rejects(quote("buy", [empty, fine, fine]), /ROUTE_EMPTY/);
  await assert.rejects(quote("sell", [fine, fine, empty]), /ROUTE_EMPTY/);
  assert.match(tradeErrorMessage(new Error("ROUTE_EMPTY"), { side: "buy", symbol: "CAT", payout: "OKB", stage: "check" }), /^There isn't enough .*Nothing was bought\..*smaller amount/);
});

const ME = addr(1), TOKEN = addr(2), QUOTE = addr(3), WOKB = addr(4), POOL = addr(5), TAX = addr(6);
const word = (n: bigint) => encodeAbiParameters([{ type: "uint256" }], [n]);
const transfer = (asset: string, from: `0x${string}`, to: `0x${string}`, n: bigint) => ({ address: asset, topics: [TRANSFER_TOPIC, pad(from), pad(to)], data: word(n) });

test("received amounts come from the receipt", () => {
  assert.equal(TRANSFER_TOPIC, toEventSelector("Transfer(address,address,uint256)"));
  assert.equal(WITHDRAWAL_TOPIC, toEventSelector("Withdrawal(address,uint256)"));
  assert.equal(TAXED_SELL_TOPIC, toEventSelector("TaxedSell(address,address,uint256,uint256,uint256)"));
  const base = { account: ME, token: TOKEN, quote: QUOTE, wokb: WOKB, native: true, taxRouter: TAX };
  assert.deepEqual(readTradeResult([transfer(TOKEN, POOL, ME, 70n)], { ...base, side: "buy" }), { tokens: 70n, paidOut: null });
  const sold = transfer(TOKEN, ME, POOL, 50n);
  const unwrap = { address: WOKB, topics: [WITHDRAWAL_TOPIC, pad(addr(9))], data: word(8n) };
  assert.deepEqual(readTradeResult([sold, unwrap], { ...base, side: "sell" }), { tokens: 50n, paidOut: 8n });
  // The tax router unwraps the tax too, so its own event is the only right figure.
  const taxed = { address: TAX, topics: [TAXED_SELL_TOPIC, pad(TOKEN), pad(ME)], data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [50n, 1n, 7n]) };
  assert.deepEqual(readTradeResult([sold, unwrap, unwrap, taxed], { ...base, side: "sell" }), { tokens: 50n, paidOut: 7n });
  assert.deepEqual(readTradeResult([sold, transfer(QUOTE, POOL, ME, 3n)], { ...base, side: "sell", native: false }), { tokens: 50n, paidOut: 3n });
  assert.deepEqual(readTradeResult([], { ...base, side: "buy" }), { tokens: null, paidOut: null });
  assert.equal(tradeDoneMessage("sell", "50", "CAT", "7 OKB"), "You received 7 OKB for 50 CAT.");
  assert.equal(tradeDoneMessage("buy", null, "CAT", "1 OKB"), "Your CAT buy went through.");
});

test("each kind of trade makes the right contract call and asks to spend the right token", () => {
  const OKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
  const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as const;
  const base = { chainKey: "mainnet", account: ME, token: TOKEN, factory: undefined, extraTaxBps: 0, amountIn: 10n, minOut: 9n, deadline: 99n } as const;
  const steps = (call: { args: readonly unknown[] }) => (call.args[1] as `0x${string}`[]).map((data) => decodeFunctionData({ abi: swapRouterAbi, data }));
  const okbBuy = tradeCall({ ...base, quote: OKB, side: "buy", payWithOkb: true });
  assert.deepEqual([okbBuy.call.functionName, okbBuy.call.args[0], steps(okbBuy.call).map((s) => s.functionName), okbBuy.call.value, okbBuy.spends], ["multicall", 99n, ["exactInputSingle"], 10n, null]);
  const okbSell = tradeCall({ ...base, quote: OKB, side: "sell", payWithOkb: true });
  assert.deepEqual([okbSell.call.functionName, okbSell.call.value, okbSell.spends], ["multicall", undefined, TOKEN]);
  const [swap, unwrap] = steps(okbSell.call);
  assert.deepEqual([swap?.functionName, unwrap?.functionName, unwrap?.args], ["exactInputSingle", "unwrapWETH9", [9n, ME]]);
  const hop = tradeCall({ ...base, quote: USDC, side: "buy", payWithOkb: true });
  assert.deepEqual([steps(hop.call).map((s) => s.functionName), hop.call.value, hop.spends], [["exactInput"], 10n, null]);
  const direct = tradeCall({ ...base, quote: USDC, side: "buy", payWithOkb: false });
  assert.deepEqual([steps(direct.call).map((s) => s.functionName), direct.call.value, direct.spends], [["exactInputSingle"], undefined, USDC]);
  const taxed = { ...base, extraTaxBps: 300 };
  const names = [
    tradeCall({ ...taxed, quote: OKB, side: "buy", payWithOkb: true }),
    tradeCall({ ...taxed, quote: USDC, side: "buy", payWithOkb: false }),
    tradeCall({ ...taxed, quote: USDC, side: "sell", payWithOkb: false }),
  ];
  assert.deepEqual(names.map((n) => [n.call.functionName, n.spends]), [["buyWithOkb", null], ["buyWithQuote", USDC], ["sellForQuote", TOKEN]]);
  assert.ok(names.every((n) => n.call.abi === taxRouterAbi));
  assert.throws(() => tradeCall({ ...taxed, quote: USDC, side: "buy", payWithOkb: true }), /must be traded in USDC/);
  assert.throws(() => tradeCall({ ...base, minOut: 0n, quote: OKB, side: "buy", payWithOkb: true }), /slippage protection/);
});

test("first buyers leave out the launch itself, routers and the creator", () => {
  const row = (tx: string, from: `0x${string}`, to: `0x${string}`, n: bigint) => ({ transactionHash: tx as `0x${string}`, args: { from, to, value: n } });
  const router = addr(20), bot = addr(21), other = addr(22), creator = addr(23);
  const found = earlyBuyersFrom(
    [
      row("0x1", POOL, creator, 500n),
      row("0x2", POOL, router, 40n),
      row("0x2", router, bot, 40n),
      row("0x3", POOL, bot, 10n),
      row("0x4", POOL, creator, 7n),
      row("0x5", creator, other, 99n),
    ],
    { txHash: "0x1", pool: POOL, notBuyers: [creator] },
  );
  assert.deepEqual(found, { wallets: 1, tokens: 50n });
});

test("wallet code loads early only for people with a saved sign-in", () => {
  const store = (keys: string[]) => ({ getItem: (k: string) => (keys.includes(k) ? "1" : null), setItem() {}, removeItem() {} });
  assert.equal(hasSavedSignIn("", store([])), false);
  assert.equal(hasSavedSignIn("", store(["privy:caid"])), false, "Privy sets this for every visitor");
  assert.equal(hasSavedSignIn("", store(["privy:token"])), true);
  assert.equal(hasSavedSignIn("", store(["okpad.wallet.signed-in"])), true);
  assert.equal(hasSavedSignIn("?privy_oauth_code=1&privy_oauth_state=2", store([])), true);
  assert.equal(hasSavedSignIn("", null), false);
});
