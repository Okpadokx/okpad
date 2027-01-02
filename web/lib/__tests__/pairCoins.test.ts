/**
 * A new coin priced in another OKPad coin. The shipped list may be empty, so two stand-in coins are added here:
 * CAT is paired with OKB (two pools between OKB and the new coin), DOG with USDG (three pools).
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { encodeFunctionData, encodeFunctionResult, decodeFunctionData, encodePacked, getAddress, type Address, type Hex } from "viem";

const at = (n: number) => `0x16000000000000000000000000000000000000${n.toString(16).padStart(2, "0")}`;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = at(1);
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = at(2);
process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS = at(3);
process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS = at(4);
process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS = at(5);
process.env.NEXT_PUBLIC_DEPLOY_BLOCK = "85000000";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const { PAIR_COINS } = await import("../pairCoins.ts");
const { FIXED_QUOTE_ASSETS, QUOTE_ASSETS, pairCoinAsset, pairCoinOf, pairCoinWarning } = await import("../quotes.ts");
const SHIPPED = QUOTE_ASSETS.length;
const E = 10n ** 18n;
const CAT = pairCoinAsset({ symbol: "CAT", name: "Cat coin", address: "0x1111111111111111111111111111111111111cA7" as Address, base: "OKB", presets: [`${15_000_000n * E}`, `${46_875_000n * E}`, `${93_750_000n * E}`] });
const DOG = pairCoinAsset({ symbol: "DOG", name: "Dog coin", address: "0xf111111111111111111111111111111111111d06" as Address, base: "USDG", presets: [`${3_000_000n * E}`, `${9_375_000n * E}`, `${18_750_000n * E}`] });
QUOTE_ASSETS.push(CAT, DOG);

const guard = await import("../txGuard.ts");
(await import("./helpers/standInCode.ts")).pinStandInCode(() => "0x6001");
const { erc20Abi, feeRouterAbi, launchpadAbi, multicall3Abi, quoteConfigAbi, swapRouterAbi } = await import("../abi.ts");
const { hopPath } = await import("../hopPath.ts");
const { computePriceImpactBps, hopConversionLegs, hopSpotQuotePerOkb } = await import("../tradeMath.ts");
const { quoteTrade, tradeCall } = await import("../trade.ts");
const { CURRENT_SUITE, V1_5_SUITE, takesPairCoins } = await import("../suites.ts");
const { averageTick, pairCoinUsd } = await import("../pairCoinPrice.ts");
const { quoteConfigMatches, readUsablePairCoins } = await import("../pairCoinStatus.ts");
const { launchMinTokens } = await import("../launchMath.ts");
const { firstBuyShare } = await import("../launchForm.ts");
const { pairGroups } = await import("../pairs.ts");
const { pairOptions, matchesPair } = await import("../homeFeed.ts");
const { findCopycatMatches, quoteAssetTargets } = await import("../copycat.ts");
const { aboutUsd, tokenPriceText } = await import("../format.ts");
const { quoteUsdFor } = await import("../prices.ts");
const { readAmount, tradeErrorMessage } = await import("../tradeChecks.ts");
const { CHAINS } = await import("../chains.ts");
import type { ChainFacts, GuardIntent, LaunchIntent, TradeIntent, TxRequest } from "../txGuard.ts";

const ME = "0x00000000000000000000000000000000000000c1" as Address;
const THIEF = "0x000000000000000000000000000000000000dEaD" as Address;
const KIT = "0x0000000000000000000000000000000000000501" as Address;
const WOKB = CHAINS.mainnet.wokb as Address;
const ROUTER = CHAINS.mainnet.swapRouter02 as Address;
const USDG = QUOTE_ASSETS.find((row) => row.symbol === "USDG")!;
const chain = { id: 196 };
const rule = (name: string) => (error: unknown) => {
  assert.ok(error instanceof guard.TxGuardError, String(error));
  assert.equal(error.rule, name, error.message);
  assert.match(error.message, /othing was sent/);
  return true;
};

// ---- the list

test("every shipped row is usable, and tickers never repeat another pair's", () => {
  const taken = new Set(FIXED_QUOTE_ASSETS.flatMap((row) => [row.symbol, row.ticker ?? row.symbol]).map((text) => text.toLowerCase()));
  for (const coin of PAIR_COINS) {
    assert.equal(getAddress(coin.address), coin.address);
    assert.ok(coin.symbol.length > 0 && coin.symbol.length <= 12 && coin.name.length <= 32);
    assert.ok(!taken.has(coin.symbol.toLowerCase()), coin.symbol);
    taken.add(coin.symbol.toLowerCase());
    assert.equal(coin.presets.length, 3);
    assert.ok(coin.presets.every((amount) => BigInt(amount) > 0n));
  }
  assert.equal(SHIPPED, FIXED_QUOTE_ASSETS.length + PAIR_COINS.length);
  assert.equal(FIXED_QUOTE_ASSETS.length, 29);
});

test("the group stays out of the picker until a coin was checked on chain", () => {
  assert.ok(!pairGroups().some((group) => group.id === "coins"));
  assert.deepEqual(pairGroups("cat coin"), []);
  assert.deepEqual(pairGroups("cat coin", new Set([CAT.id])).map((group) => [group.label, group.items.map((row) => row.symbol)]), [["OKPad coins", ["CAT"]]]);
});

test("the home filter offers the family only when a listed token uses it", () => {
  const row = (quote: string) => ({ quote });
  assert.ok(!pairOptions([row(WOKB)]).groups.some((group) => group.label === "OKPad coins"));
  const some = pairOptions([row(WOKB), row(CAT.address)]);
  assert.ok(some.groups.some((group) => group.value === "group:coins"));
  assert.deepEqual(some.pairs.map((pair) => pair.label), ["OKB", "CAT"]);
  assert.equal(matchesPair(CAT.address, "group:coins"), true);
  assert.equal(matchesPair(CAT.address, "group:blue"), false);
});

test("people are told what the pair means in plain words", () => {
  assert.equal(pairCoinWarning("CAT"), "This coin is priced in CAT. If CAT falls, this coin's dollar value falls too.");
  assert.equal(pairCoinOf({ quote: CAT.address })?.symbol, "CAT");
  assert.equal(pairCoinOf({ quote: WOKB }), null);
});

test("a new coin that copies a pair coin's name is flagged, the pair coin itself is not", () => {
  const targets = quoteAssetTargets(QUOTE_ASSETS);
  const hits = findCopycatMatches({ name: "C\u0430t Coin", symbol: "$CAT" }, targets);
  assert.deepEqual(new Set(hits.map((hit) => hit.targetAddress)), new Set([CAT.address]));
  assert.deepEqual(findCopycatMatches({ name: CAT.name, symbol: CAT.symbol, address: CAT.address }, targets), []);
});

// ---- decimals and amounts

test("pair coins count in 18 decimals and amounts above a million are fine", () => {
  assert.deepEqual([CAT.decimals, DOG.decimals], [18, 18]);
  const typed = readAmount("5,250,000.5", "buy", 18, "CAT", true);
  assert.deepEqual(typed.ok && typed.value, 5_250_000n * E + E / 2n);
  // OKB keeps its limit.
  assert.equal(readAmount("5250000", "buy", 18, "OKB").ok, false);
});

// ---- routes and price impact

const path = (...parts: (Address | number)[]) => encodePacked(parts.map((part) => (typeof part === "number" ? "uint24" : "address")) as never, parts as never) as Hex;

test("OKB reaches the new coin through the pair coin's own pool, and back the same way", () => {
  assert.equal(hopPath(CAT.address, KIT, true), path(WOKB, 10_000, CAT.address, 10_000, KIT));
  assert.equal(hopPath(CAT.address, KIT, false), path(KIT, 10_000, CAT.address, 10_000, WOKB));
  assert.equal(hopPath(DOG.address, KIT, true), path(WOKB, 500, USDG.address, 10_000, DOG.address, 10_000, KIT));
  assert.equal(hopPath(DOG.address, KIT, false), path(KIT, 10_000, DOG.address, 10_000, USDG.address, 500, WOKB));
  assert.deepEqual(hopConversionLegs(CAT), [{ tokenIn: WOKB, tokenOut: CAT.address, fee: 10_000 }]);
  assert.deepEqual(hopConversionLegs(DOG)?.map((leg) => [leg.tokenOut, leg.fee]), [[USDG.address, 500], [DOG.address, 10_000]]);
});

/** A full range pool: x of money, y of coins, 1% fee. */
class Pool {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
  spot() {
    return this.x / this.y;
  }
  buy(pay: number) {
    const net = pay * 0.99;
    return this.y - (this.x * this.y) / (this.x + net);
  }
  sell(coins: number) {
    const net = coins * 0.99;
    return this.x - (this.x * this.y) / (this.y + net);
  }
}
const sqrtOf = (token1PerToken0: number) => BigInt(Math.round(Math.sqrt(token1PerToken0) * 2 ** 60)) * 2n ** 36n;
const wei = (units: number) => BigInt(Math.round(units * 1e6)) * 10n ** 12n;

test("price impact counts the pair coin's pool as well as the new coin's", () => {
  const catPool = new Pool(272, 118_000_000); // OKB for CAT, thin
  const kitPool = new Pool(40_000_000, 375_000_000); // CAT for KIT
  const rate = hopSpotQuotePerOkb([{ sqrtPriceX96: sqrtOf(1 / catPool.spot()), tokenInIsToken0: true }])!;
  const poolSpot = { sqrtPriceX96: sqrtOf(kitPool.spot()), tokenIsToken0: true };
  const pay = 20;
  const cats = catPool.buy(pay);
  const kits = kitPool.buy(cats);
  const both = computePriceImpactBps({ side: "buy", amountIn: wei(pay), quoteOut: wei(kits), poolSpot, useHop: true, hopQuotePerOkb: rate })!;
  const second = computePriceImpactBps({ side: "buy", amountIn: wei(cats), quoteOut: wei(kits), poolSpot })!;
  const fair = pay / catPool.spot() / kitPool.spot();
  assert.ok(Math.abs(both - (1 - kits / fair) * 10_000) <= 2, `${both}`);
  assert.ok(both > second + 500, `one pool says ${second}, both say ${both}`);

  const okb = catPool.sell(kitPool.sell(kits));
  const back = computePriceImpactBps({ side: "sell", amountIn: wei(kits), quoteOut: wei(okb), poolSpot, useHop: true, hopQuotePerOkb: rate })!;
  assert.ok(Math.abs(back - (1 - okb / (kits * kitPool.spot() * catPool.spot())) * 10_000) <= 2, `${back}`);
  // Without the pair coin's price the impact is unknown, never understated.
  assert.equal(computePriceImpactBps({ side: "buy", amountIn: wei(pay), quoteOut: wei(kits), poolSpot, useHop: true, hopQuotePerOkb: null }), null);
});

test("a trade stops when any pool on the way would run dry, in both directions", async () => {
  const MIN = 4295128740n;
  const base = { chainKey: "mainnet" as const, token: KIT, factory: CURRENT_SUITE.factory, quote: CAT.address, payWithOkb: true, amountIn: E };
  const client = (after: bigint[]) => ({ simulateContract: async () => ({ result: [5n * E, after, [0, 0], 0n] }) }) as never;
  for (const side of ["buy", "sell"] as const) {
    assert.equal(await quoteTrade({ ...base, side, client: client([2n ** 96n, 2n ** 96n]) }), 5n * E);
    await assert.rejects(quoteTrade({ ...base, side, client: client([2n ** 96n, MIN]) }), /ROUTE_EMPTY/);
    await assert.rejects(quoteTrade({ ...base, side, client: client([MIN, 2n ** 96n]) }), /(POOL|ROUTE)_EMPTY/);
  }
  assert.match(tradeErrorMessage(new Error("ROUTE_EMPTY"), { side: "buy", symbol: "KIT", payout: "OKB", stage: "check" }), /Nothing was bought\. Use a smaller amount/);
});

// ---- dollar value

const tickOf = (price: number) => Math.floor(Math.log(price) / Math.log(1.0001));

test("a pumped pair pool does not lift the dollar value, a fall shows at once", () => {
  const fair = 2.4e-6; // OKB for one CAT
  const pool = { averageTick: tickOf(fair), coinIsToken0: true, baseBalance: 240n * E, baseDecimals: 18 };
  const usd = pairCoinUsd({ ...pool, sqrtPriceX96: sqrtOf(fair) }, 84);
  assert.ok(Math.abs(usd - fair * 84) / usd < 0.001);
  const pumped = pairCoinUsd({ ...pool, sqrtPriceX96: sqrtOf(fair * 50) }, 84);
  assert.ok(Math.abs(pumped - usd) / usd < 0.001, "50 times higher for a moment changes nothing");
  const dumped = pairCoinUsd({ ...pool, sqrtPriceX96: sqrtOf(fair / 10) }, 84);
  assert.ok(Math.abs(dumped - usd / 10) / dumped < 0.001);
});

test("the dollar value is right in both token orders and for 6 decimal stablecoins", () => {
  const fair = 0.00025; // USDG for one DOG
  const raw = fair * 1e-12;
  for (const coinIsToken0 of [true, false]) {
    const ratio = coinIsToken0 ? raw : 1 / raw;
    const usd = pairCoinUsd({ sqrtPriceX96: sqrtOf(ratio), averageTick: tickOf(ratio), coinIsToken0, baseBalance: 20_000_000_000n, baseDecimals: 6 }, 1);
    assert.ok(Math.abs(usd - fair) / fair < 0.001, `${usd}`);
  }
  assert.equal(averageTick(0n, -1_801n, 1_800), -2);
});

test("no history, no base price or almost nothing in the pool means no dollar price", () => {
  const good = { sqrtPriceX96: sqrtOf(2.4e-6), averageTick: tickOf(2.4e-6), coinIsToken0: true, baseBalance: 240n * E, baseDecimals: 18 };
  assert.ok(pairCoinUsd(good, 84) > 0);
  assert.equal(pairCoinUsd({ ...good, averageTick: null }, 84), 0);
  assert.equal(pairCoinUsd(good, 0), 0);
  assert.equal(pairCoinUsd({ ...good, baseBalance: 11n * E }, 84), 0);
  assert.equal(pairCoinUsd({ ...good, sqrtPriceX96: 0n }, 84), 0);
});

test("dollar amounts are marked as estimates, and fall back to the pair coin", () => {
  const token = { quote: CAT.address, quoteSymbol: "CAT", quoteDecimals: 18, price: 3n * E, priceUsd: 0.0006 };
  assert.equal(aboutUsd(token), "~");
  assert.equal(aboutUsd({ quote: WOKB }), "");
  assert.match(tokenPriceText(token), /^~\$0\.0006/);
  assert.equal(tokenPriceText({ ...token, priceUsd: 0 }), "3 CAT");
  assert.equal(quoteUsdFor(token as never, {}), 0);
  // A ticker that reads like a dollar never becomes one.
  assert.equal(quoteUsdFor({ quote: CAT.address, quoteSymbol: "USDC" } as never, {}), 0);
});

// ---- which coins can be picked

const configOf = (asset: typeof CAT, over: Partial<{ allowed: boolean; decimals: number; preset0: bigint }> = {}) =>
  [over.allowed ?? true, over.decimals ?? 18, over.preset0 ?? asset.presets[0]!.amount, asset.presets[1]!.amount, asset.presets[2]!.amount] as const;

test("a coin is offered only while the launch contract agrees with its row and nobody hid it", async () => {
  let rows: Record<string, ReturnType<typeof configOf> | null> = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    const { id, method, params } = JSON.parse(init.body) as { id: number; method: string; params: [{ data: Hex }] };
    assert.equal(method, "eth_call");
    const { args } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
    const result = (args![0] as readonly { target: Address; callData: Hex }[]).map((call) => {
      assert.equal(call.target.toLowerCase(), CURRENT_SUITE.factory.toLowerCase());
      const asked = decodeFunctionData({ abi: quoteConfigAbi, data: call.callData }).args[0].toLowerCase();
      const row = rows[asked];
      return row ? { success: true, returnData: encodeFunctionResult({ abi: quoteConfigAbi, functionName: "quoteConfig", result: row as never }) } : { success: false, returnData: "0x" as Hex };
    });
    return Response.json({ jsonrpc: "2.0", id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result }) });
  }) as typeof fetch;
  try {
    const none = async () => new Set<string>();
    const both = { [CAT.address.toLowerCase()]: configOf(CAT), [DOG.address.toLowerCase()]: configOf(DOG) };
    rows = both;
    assert.deepEqual(await readUsablePairCoins("mainnet", none), new Set([CAT.id, DOG.id]));
    for (const broken of [configOf(CAT, { allowed: false }), configOf(CAT, { decimals: 6 }), configOf(CAT, { preset0: 1n }), null]) {
      rows = { ...both, [CAT.address.toLowerCase()]: broken };
      assert.deepEqual(await readUsablePairCoins("mainnet", none), new Set([DOG.id]));
    }
    rows = both;
    assert.deepEqual(await readUsablePairCoins("mainnet", async () => new Set([DOG.address.toLowerCase()])), new Set([CAT.id]));
    // Not knowing what is hidden is not the same as nothing being hidden.
    assert.deepEqual(await readUsablePairCoins("mainnet", async () => { throw new Error("down"); }), new Set());
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(quoteConfigMatches(CAT, configOf(CAT)), true);
  assert.equal(takesPairCoins(CURRENT_SUITE), true);
  assert.equal(takesPairCoins(V1_5_SUITE), false);
});

// ---- the transaction guard

const NOW = 1_800_000_000n;
type Route = { side: "buy" | "sell"; quote: Address; payWithOkb: boolean; tax?: number };
const ROUTES: Route[] = (["buy", "sell"] as const).flatMap((side) => [CAT, DOG].flatMap((coin) => [true, false].map((payWithOkb) => ({ side, quote: coin.address, payWithOkb }))));
const facts = (route: Route, suite = CURRENT_SUITE): ChainFacts => ({ chainTime: NOW, launched: { suite, info: { token: KIT, symbol: "KIT", quote: route.quote, extraTaxBps: route.tax ?? 0, createdAt: 1n } } });
const intentFor = (route: Route): TradeIntent => ({ kind: "trade", side: route.side, token: KIT, symbol: "KIT", quote: route.quote, quoteDecimals: 18, extraTaxBps: route.tax ?? 0, payWithOkb: route.payWithOkb, amountIn: 1_000n, minOut: 900n, quotedAt: Date.now() });
const requestFor = (route: Route, over: Partial<{ account: Address; amountIn: bigint; minOut: bigint; quote: Address; token: Address }> = {}): TxRequest => ({
  ...tradeCall({ chainKey: "mainnet", account: ME, token: KIT, factory: CURRENT_SUITE.factory, quote: route.quote, extraTaxBps: route.tax ?? 0, side: route.side, payWithOkb: route.payWithOkb, amountIn: 1_000n, minOut: 900n, deadline: NOW + 600n, ...over }).call,
  account: ME,
  chain,
});

/** The same request with some values of its swap changed. */
const withSwap = (request: TxRequest, over: Record<string, unknown>): TxRequest => {
  const [deadline, [step, ...rest]] = request.args as [bigint, Hex[]];
  const { functionName, args } = decodeFunctionData({ abi: swapRouterAbi, data: step! });
  return { ...request, args: [deadline, [encodeFunctionData({ abi: swapRouterAbi, functionName, args: [{ ...(args[0] as object), ...over }] } as never), ...rest]] };
};

test("guard: every honest trade passes, with the pair coin named in the summary", () => {
  for (const route of ROUTES) {
    guard.checkCall(requestFor(route), intentFor(route), facts(route));
    const line = guard.describeCall(requestFor(route), intentFor(route), facts(route));
    assert.match(line, route.payWithOkb ? /OKB/ : /CAT|DOG/);
  }
  const taxed: Route = { side: "buy", quote: CAT.address, payWithOkb: false, tax: 200 };
  guard.checkCall(requestFor(taxed), intentFor(taxed), facts(taxed));
});

test("guard: a trade through another coin, for another wallet or for less is refused", () => {
  for (const route of ROUTES) {
    const other = route.quote === CAT.address ? DOG.address : CAT.address;
    assert.throws(() => guard.checkCall(requestFor(route, { quote: other }), intentFor(route), facts(route)), rule("mismatch"));
    assert.throws(() => guard.checkCall(requestFor(route, { account: THIEF }), intentFor(route), facts(route)), rule("recipient"));
    assert.throws(() => guard.checkCall(requestFor(route, { minOut: 1n }), intentFor(route), facts(route)), rule("min-out"));
    assert.throws(() => guard.checkCall({ ...requestFor(route), address: THIEF }, intentFor(route), facts(route)), rule("target"));
    // The chain says the token is paired with something else.
    assert.throws(() => guard.checkCall(requestFor(route), intentFor(route), facts({ ...route, quote: other })), rule("mismatch"));
    // V1.5 never has coin pairs, whatever a page or node says.
    assert.throws(() => guard.checkCall(requestFor(route), intentFor(route), facts(route, V1_5_SUITE)), rule("mismatch"));
    if (route.payWithOkb) {
      const honest = requestFor(route);
      if (route.side === "buy") {
        for (const bad of [path(WOKB, 10_000, THIEF, 10_000, KIT), path(WOKB, 10_000, route.quote, 3_000, KIT), path(WOKB, 10_000, route.quote, 10_000, THIEF), path(WOKB, 10_000, KIT)]) {
          assert.throws(() => guard.checkCall(withSwap(honest, { path: bad }), intentFor(route), facts(route)), rule("mismatch"));
        }
      }
    }
  }
  const unknown = "0x2222222222222222222222222222222222222222" as Address;
  assert.throws(() => guard.checkCall(requestFor(ROUTES[1]!), { ...intentFor(ROUTES[1]!), quote: unknown }, facts({ ...ROUTES[1]!, quote: unknown })), rule("mismatch"));
});

test("guard: paying with the pair coin approves this amount for the router and nothing else", () => {
  const route: Route = { side: "buy", quote: CAT.address, payWithOkb: false };
  const approve = (spender: Address, amount: bigint, to = CAT.address): TxRequest => ({ account: ME, chain, address: to, abi: erc20Abi, functionName: "approve", args: [spender, amount] });
  const intent = (amount: bigint): GuardIntent => ({ kind: "approve", amount, for: intentFor(route) });
  guard.checkCall(approve(ROUTER, 1_000n), intent(1_000n), facts(route));
  assert.throws(() => guard.checkCall(approve(THIEF, 1_000n), intent(1_000n), facts(route)), rule("approval"));
  assert.throws(() => guard.checkCall(approve(ROUTER, 2_000n), intent(2_000n), facts(route)), rule("approval"));
  assert.throws(() => guard.checkCall(approve(ROUTER, 1_000n, DOG.address), intent(1_000n), facts(route)), rule("target"));
});

const FEE = 10n ** 16n;
const BUY = 1_000_000n * E;
const LAUNCH: LaunchIntent = { kind: "launch", name: "Kit", symbol: "KIT", quote: CAT.address, buyAmount: BUY, feeRecipient: ME, extraTaxBps: 0, preset: 0 };
const coinInfo = (over: Partial<{ token: Address; quote: Address; extraTaxBps: number }> = {}, suite = CURRENT_SUITE) => ({ suite, info: { token: CAT.address, symbol: "CAT", quote: WOKB, extraTaxBps: 0, createdAt: 1n, ...over } });
const pairFacts = (config: ReturnType<typeof configOf> = configOf(CAT), launched = coinInfo()): ChainFacts => ({ pairCoin: { config, launched } });
const launchRequest = (over: Record<number, unknown> = {}): TxRequest => {
  const args: unknown[] = ["Kit", "KIT", "{}", ME, 0, `0x${"1".repeat(64)}`, launchMinTokens(BUY, CAT.presets[0]!.amount), CAT.address, 0, BUY];
  for (const [i, value] of Object.entries(over)) args[Number(i)] = value;
  return { account: ME, chain, address: CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "launchQuoted", args, value: FEE };
};

test("guard: a launch paired with a coin passes only when the chain agrees with this build", () => {
  guard.checkCall(launchRequest(), LAUNCH, pairFacts());
  assert.match(guard.describeCall(launchRequest(), LAUNCH, pairFacts()), /^You send 0\.01 OKB and 1000000 CAT, and KIT is created/);
  const refuse = (name: string, on: ChainFacts) => {
    assert.throws(() => guard.checkCall(launchRequest(), LAUNCH, on), rule(name));
    const approval: TxRequest = { account: ME, chain, address: CAT.address, abi: erc20Abi, functionName: "approve", args: [CURRENT_SUITE.factory, BUY] };
    assert.throws(() => guard.checkCall(approval, { kind: "approve", amount: BUY, for: LAUNCH }, on), rule(name));
  };
  refuse("provenance", {});
  refuse("mismatch", pairFacts(configOf(CAT, { allowed: false })));
  refuse("mismatch", pairFacts(configOf(CAT, { decimals: 6 })));
  refuse("mismatch", pairFacts(configOf(CAT, { preset0: 1n })));
  refuse("provenance", pairFacts(configOf(CAT), coinInfo({}, V1_5_SUITE)));
  refuse("provenance", pairFacts(configOf(CAT), coinInfo({ token: DOG.address })));
  refuse("mismatch", pairFacts(configOf(CAT), coinInfo({ extraTaxBps: 100 })));
  // A coin that is itself paired with a launch coin.
  refuse("mismatch", pairFacts(configOf(CAT), coinInfo({ quote: DOG.address })));
});

test("guard: a launch with another start size, a weak first buy or another pair is refused", () => {
  const on = pairFacts();
  assert.throws(() => guard.checkCall(launchRequest({ 4: 2 }), LAUNCH, on), rule("mismatch"));
  assert.throws(() => guard.checkCall(launchRequest(), { ...LAUNCH, preset: undefined }, on), rule("mismatch"));
  assert.throws(() => guard.checkCall(launchRequest({ 6: 1n }), LAUNCH, on), rule("min-out"));
  assert.throws(() => guard.checkCall(launchRequest({ 7: DOG.address }), LAUNCH, on), rule("mismatch"));
  assert.throws(() => guard.checkCall(launchRequest({ 9: BUY + 1n }), LAUNCH, on), rule("mismatch"));
  assert.throws(() => guard.checkCall({ ...launchRequest(), value: FEE + 1n }, LAUNCH, on), rule("value"));
  assert.throws(() => guard.checkCall({ ...launchRequest(), address: V1_5_SUITE.factory }, LAUNCH, on), rule("target"));
  // The least a first buy returns is 95% of the share the page shows.
  const share = Number(launchMinTokens(BUY, CAT.presets[0]!.amount)) / 1e27;
  assert.ok(Math.abs(share - firstBuyShare(BUY, CAT.presets[0]!.amount) * 0.95) < 1e-9);
  assert.equal(launchMinTokens(0n, 5n), 0n);
});

test("guard: creator fees in the pair coin are claimed from V1.6 only", () => {
  const claim = (address: Address, quote = CAT.address): TxRequest => ({ account: ME, chain, address, abi: feeRouterAbi, functionName: "claimCreatorFeesQuote", args: [quote] });
  const intent: GuardIntent = { kind: "claim-fees", quote: CAT.address };
  guard.checkCall(claim(CURRENT_SUITE.feeRouter), intent, {});
  assert.throws(() => guard.checkCall(claim(V1_5_SUITE.feeRouter), intent, {}), rule("mismatch"));
  assert.throws(() => guard.checkCall(claim(CURRENT_SUITE.feeRouter, DOG.address), intent, {}), rule("mismatch"));
  assert.throws(() => guard.checkCall(claim(THIEF), intent, {}), rule("target"));
});

test("guard: the whole path asks X Layer about the pair coin before the wallet opens", async () => {
  const revert = Object.assign(new Error("reverted"), { name: "ContractFunctionRevertedError" });
  const run = async (over: { config?: ReturnType<typeof configOf>; launchedBy?: Address; fail?: boolean; coin?: typeof CAT } = {}) => {
    const sent: TxRequest[] = [];
    const client = {
      getCode: async () => "0x6001" as Hex,
      readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args: readonly unknown[] }) => {
        if (over.fail) throw new Error("fetch failed");
        if (functionName === "quoteConfig") {
          assert.equal(address, CURRENT_SUITE.factory);
          return over.config ?? configOf(CAT);
        }
        if (address !== (over.launchedBy ?? CURRENT_SUITE.factory)) throw revert;
        return { token: args[0], symbol: "CAT", quote: WOKB, extraTaxBps: 0, createdAt: 1n };
      },
    };
    const walletClient = { getChainId: async () => 196, getAddresses: async () => [ME], request: async () => assert.fail("not used"), writeContract: async (request: TxRequest) => (sent.push(request), "0xabc") };
    await guard.guarded({ walletClient: walletClient as never, account: ME, client: client as never }, LAUNCH).writeContract(launchRequest());
    return sent.length;
  };
  // Refusals first: a coin that was confirmed once is remembered for the page's life.
  await assert.rejects(run({ fail: true }), rule("unread"));
  await assert.rejects(run({ launchedBy: THIEF }), rule("provenance"));
  await assert.rejects(run({ config: configOf(CAT, { allowed: false }) }), rule("mismatch"));
  assert.equal(await run(), 1);
});
