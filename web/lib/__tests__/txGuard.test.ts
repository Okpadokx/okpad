/** A tampered page, server answer or token must not get past the guard. One test per rule, plus the wiring. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { decodeFunctionData, encodeFunctionData, keccak256, type Address, type Hex } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const guard = await import("../txGuard.ts");
const { setGuardSession } = await import("../guardSession.ts");
const { PINNED_CODE_HASHES } = await import("../codeHashes.ts");
const SHIPPED_PINS = { ...PINNED_CODE_HASHES };
(await import("./helpers/standInCode.ts")).pinStandInCode(() => "0x6001");
const { erc20Abi, launchpadAbi, lpLockerAbi, feeRouterAbi, holderDividendPoolAbi, swapRouterAbi } = await import("../abi.ts");
const { tradeCall, raisedMinOut } = await import("../trade.ts");
const { CURRENT_SUITE } = await import("../suites.ts");
const { QUOTE_ASSETS } = await import("../quotes.ts");
const { CHAINS } = await import("../chains.ts");
const { plainActionError } = await import("../formErrors.ts");
const { tradeErrorMessage } = await import("../tradeChecks.ts");
const { siteVersionState, SITE_CONTRACTS_ID } = await import("../siteVersion.ts");
const { cleanDisplayText } = await import("../tokenText.ts");
const profile = await import("../profile.ts");
const { buildReferralCodeSignMessage } = await import("../referralCodes.ts");
const { buildModerationMessage } = await import("../moderation.ts");
import type { ChainFacts, GuardIntent, LaunchIntent, TradeIntent, TxRequest } from "../txGuard.ts";

const ME = "0x00000000000000000000000000000000000000c1" as Address;
const THIEF = "0x000000000000000000000000000000000000dEaD" as Address;
const TOKEN = "0x0000000000000000000000000000000000000501" as Address;
const POOL = "0x0000000000000000000000000000000000000d01" as Address;
const WOKB = CHAINS.mainnet.wokb as Address;
const ROUTER = CHAINS.mainnet.swapRouter02 as Address;
const USDC = QUOTE_ASSETS.find((quote) => quote.symbol === "USDC")!;
const XBTC = QUOTE_ASSETS.find((quote) => quote.symbol === "xBTC")!;
const chain = { id: 196 };

/** X Layer's clock, in seconds. */
const NOW = 1_800_000_000n;
type Route = { side: "buy" | "sell"; quote: Address; tax: number; payWithOkb: boolean };
const facts = (route: Pick<Route, "quote" | "tax">): ChainFacts => ({
  chainTime: NOW,
  launched: { suite: CURRENT_SUITE, info: { token: TOKEN, symbol: "CAT", quote: route.quote, extraTaxBps: route.tax, createdAt: 1n } },
});
const intentFor = (route: Route): TradeIntent => ({
  kind: "trade", side: route.side, token: TOKEN, symbol: "CAT", quote: route.quote, extraTaxBps: route.tax, payWithOkb: route.payWithOkb, amountIn: 1_000n, minOut: 900n, quotedAt: Date.now(),
});
function requestFor(route: Route, over: Partial<{ account: Address; amountIn: bigint; minOut: bigint; token: Address; deadline: bigint }> = {}): TxRequest {
  const { call } = tradeCall({
    chainKey: "mainnet", account: ME, token: TOKEN, factory: CURRENT_SUITE.factory, quote: route.quote, extraTaxBps: route.tax, side: route.side, payWithOkb: route.payWithOkb, amountIn: 1_000n, minOut: 900n, deadline: NOW + 600n, ...over,
  });
  return { ...call, account: ME, chain };
}
/** The same request with some values of its swap changed. */
const withSwap = (request: TxRequest, over: Record<string, unknown>): TxRequest => {
  const [deadline, [step, ...rest]] = request.args as [bigint, Hex[]];
  const { functionName, args } = decodeFunctionData({ abi: swapRouterAbi, data: step! });
  return { ...request, args: [deadline, [encodeFunctionData({ abi: swapRouterAbi, functionName, args: [{ ...(args[0] as object), ...over }] } as never), ...rest]] };
};
const rule = (name: string) => (error: unknown) => {
  assert.ok(error instanceof guard.TxGuardError, String(error));
  assert.equal(error.rule, name, error.message);
  // Every refusal reaches the screen word for word.
  assert.ok(error.message.length <= 160 && !/0x[0-9a-f]{16}/i.test(error.message));
  assert.equal(plainActionError(error, "fallback"), error.message);
  assert.equal(tradeErrorMessage(error, { side: "buy", symbol: "CAT", payout: "OKB", stage: "sign" }), error.message);
  return true;
};

const ROUTES: Route[] = (["buy", "sell"] as const).flatMap((side) => [
  { side, quote: WOKB, tax: 0, payWithOkb: true },
  { side, quote: USDC.address, tax: 0, payWithOkb: true },
  { side, quote: USDC.address, tax: 0, payWithOkb: false },
  { side, quote: XBTC.address, tax: 0, payWithOkb: true },
  { side, quote: WOKB, tax: 200, payWithOkb: true },
  { side, quote: USDC.address, tax: 200, payWithOkb: false },
]);

test("every real trade passes, and the summary names what leaves, the least back and the contract", () => {
  for (const route of ROUTES) {
    guard.checkCall(requestFor(route), intentFor(route), facts(route));
    const line = guard.describeCall(requestFor(route), intentFor(route), facts(route));
    assert.match(line, /^You send .+ and get at least .+\. Contract: (Uniswap router|OKPad TaxRouter.*), 0x.+\.$/);
  }
  const usdcBuy = ROUTES[2]!;
  assert.match(guard.describeCall(requestFor(usdcBuy), intentFor(usdcBuy), facts(usdcBuy)), /^You send 0\.001 USDC /);
});

test("chain: only X Layer", () => {
  const route = ROUTES[0]!;
  for (const other of [{ id: 1 }, null, undefined]) assert.throws(() => guard.checkCall({ ...requestFor(route), chain: other }, intentFor(route), facts(route)), rule("chain"));
});

test("target: any other contract is refused on every route", () => {
  for (const route of ROUTES) assert.throws(() => guard.checkCall({ ...requestFor(route), address: THIEF }, intentFor(route), facts(route)), rule("target"));
  // The right name on the wrong contract: a taxed trade sent to the plain router skips the tax contract.
  const taxed = ROUTES[4]!;
  assert.throws(() => guard.checkCall({ ...requestFor(taxed), address: ROUTER }, intentFor(taxed), facts(taxed)), rule("target"));
});

test("function: a transfer, permit or extra step is refused", () => {
  const route = ROUTES[0]!;
  const transfer = [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [] }] as const;
  assert.throws(() => guard.checkCall({ ...requestFor(route), abi: transfer, functionName: "transfer", args: [THIEF, 5n], value: 0n }, intentFor(route), facts(route)), rule("function"));
  const sell = ROUTES[6]!;
  const honest = requestFor(sell);
  const [deadline, steps] = honest.args as [bigint, Hex[]];
  assert.throws(() => guard.checkCall({ ...honest, args: [deadline, [...steps, steps[1]!]] }, intentFor(sell), facts(sell)), rule("function"));
  assert.throws(() => guard.checkCall(requestFor(ROUTES[0]!), intentFor(sell), facts(sell)), (error: unknown) => error instanceof guard.TxGuardError);
});

test("recipient: money can only come back to the connected wallet", () => {
  // Taxed trades name no recipient: the tax contract pays the caller.
  for (const route of ROUTES.filter((row) => row.tax === 0)) {
    assert.throws(() => guard.checkCall(requestFor(route, { account: THIEF }), intentFor(route), facts(route)), rule("recipient"));
  }
});

test("value and amount: exactly what the page shows", () => {
  for (const route of ROUTES) {
    const more = requestFor(route, { amountIn: 1_001n });
    assert.throws(() => guard.checkCall(more, intentFor(route), facts(route)), rule(more.value ? "value" : "mismatch"));
    assert.throws(() => guard.checkCall({ ...requestFor(route), value: (requestFor(route).value ?? 0n) + 1n }, intentFor(route), facts(route)), rule("value"));
  }
});

test("minimum out: never missing, zero or under what the page shows", () => {
  for (const route of ROUTES) {
    assert.throws(() => guard.checkCall(requestFor(route, { minOut: 899n }), intentFor(route), facts(route)), rule("min-out"));
    assert.throws(() => guard.checkCall(requestFor(route), { ...intentFor(route), minOut: 0n }, facts(route)), rule("min-out"));
  }
  const single = requestFor(ROUTES[0]!);
  assert.throws(() => guard.checkCall(withSwap(single, { amountOutMinimum: 0n }), intentFor(ROUTES[0]!), facts(ROUTES[0]!)), rule("min-out"));
});

test("deadline: every router trade has one, between two and fifteen minutes away on X Layer's clock", () => {
  for (const route of ROUTES.filter((row) => row.tax === 0)) {
    for (const seconds of [120n, 600n, 900n]) guard.checkCall(requestFor(route, { deadline: NOW + seconds }), intentFor(route), facts(route));
    for (const seconds of [-600n, 0n, 119n, 901n, 86_400n]) assert.throws(() => guard.checkCall(requestFor(route, { deadline: NOW + seconds }), intentFor(route), facts(route)), rule("deadline"));
    assert.throws(() => guard.checkCall(requestFor(route), intentFor(route), { ...facts(route), chainTime: undefined }), rule("unread"));
  }
  // The TaxRouter takes no time limit, so its trades are the same with or without a clock.
  for (const route of ROUTES.filter((row) => row.tax > 0)) guard.checkCall(requestFor(route), intentFor(route), { ...facts(route), chainTime: undefined });
});

test("a price from a lying server is raised to what X Layer says, never lowered", () => {
  assert.equal(raisedMinOut(1n, 1_000n, 100), 990n);
  assert.equal(raisedMinOut(995n, 1_000n, 100), 995n);
  assert.throws(() => raisedMinOut(1n, 0n, 100), /quote unavailable/);
});

test("what the server says about a token must match the chain", () => {
  const route = ROUTES[2]!;
  const honest = intentFor(route);
  const refuse = (intent: TradeIntent, on: ChainFacts, name = "mismatch") => assert.throws(() => guard.checkCall(requestFor(route), intent, on), rule(name));
  refuse(honest, {}, "provenance");
  refuse(honest, facts({ quote: WOKB, tax: 0 }));
  refuse(honest, facts({ quote: USDC.address, tax: 300 }));
  // "5 USDC" read with 18 decimals would be five trillion.
  refuse({ ...honest, quoteDecimals: 18 }, facts(route));
  refuse({ ...honest, symbol: "OKB" }, facts(route));
  // An unknown pair coin could be any contract at all.
  assert.throws(() => guard.checkCall(requestFor(route), { ...honest, quote: THIEF }, facts({ quote: THIEF, tax: 0 })), rule("mismatch"));
});

test("route: another token, fee tier or path is refused", () => {
  const route = ROUTES[0]!;
  assert.throws(() => guard.checkCall(requestFor(route, { token: THIEF }), intentFor(route), facts(route)), rule("mismatch"));
  assert.throws(() => guard.checkCall(withSwap(requestFor(route), { fee: 500 }), intentFor(route), facts(route)), rule("mismatch"));
  const hop = ROUTES[1]!;
  const hopArgs = decodeFunctionData({ abi: swapRouterAbi, data: (requestFor(hop).args![1] as Hex[])[0]! }).args[0] as unknown as { path: Hex };
  const path = hopArgs.path.replace(TOKEN.slice(2), THIEF.slice(2).toLowerCase()) as Hex;
  assert.notEqual(path, hopArgs.path);
  assert.throws(() => guard.checkCall(withSwap(requestFor(hop), { path }), intentFor(hop), facts(hop)), rule("mismatch"));
});

test("approve: our router, this amount, never unlimited", () => {
  const route = ROUTES[8]!; // sell for USDC
  const approve = (spender: Address, amount: bigint, to: Address = TOKEN): TxRequest => ({ account: ME, chain, address: to, abi: erc20Abi, functionName: "approve", args: [spender, amount] });
  const intent = (amount: bigint, trade = intentFor(route)): GuardIntent => ({ kind: "approve", amount, for: trade });
  guard.checkCall(approve(ROUTER, 1_000n), intent(1_000n), facts(route));
  guard.checkCall(approve(ROUTER, 0n), intent(0n), facts(route));
  assert.match(guard.describeCall(approve(ROUTER, 1_000n), intent(1_000n), facts(route)), /CAT and no more\. Contract: Uniswap router/);

  assert.throws(() => guard.checkCall(approve(THIEF, 1_000n), intent(1_000n), facts(route)), rule("approval"));
  assert.throws(() => guard.checkCall(approve(CURRENT_SUITE.taxRouter, 1_000n), intent(1_000n), facts(route)), rule("approval"));
  assert.throws(() => guard.checkCall(approve(ROUTER, 1_001n), intent(1_000n), facts(route)), rule("approval"));
  assert.throws(() => guard.checkCall(approve(ROUTER, 5_000n), intent(5_000n), facts(route)), rule("approval"));
  const huge = 2n ** 256n - 1n;
  assert.throws(() => guard.checkCall(approve(ROUTER, huge), intent(huge, { ...intentFor(route), amountIn: huge }), facts(route)), rule("approval"));
  // Another coin of the same wallet.
  assert.throws(() => guard.checkCall(approve(ROUTER, 1_000n, USDC.address), intent(1_000n), facts(route)), rule("target"));
  // Buying with OKB needs no approval.
  assert.throws(() => guard.checkCall(approve(ROUTER, 1_000n), intent(1_000n, intentFor(ROUTES[0]!)), facts(ROUTES[0]!)), rule("approval"));
  assert.throws(() => guard.checkCall({ ...approve(ROUTER, 1_000n), functionName: "transfer", abi: [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [] }] }, intent(1_000n), facts(route)), rule("function"));
});

test("launch: fee, first buy, fee wallet and pair are the ones on the review step", () => {
  const fee = 10n ** 16n;
  const intent: LaunchIntent = { kind: "launch", name: "Cat", symbol: "CAT", quote: WOKB, buyAmount: 5n, feeRecipient: ME, extraTaxBps: 100 };
  const request = (over: Record<number, unknown> = {}, value = fee + 5n): TxRequest => {
    const args: unknown[] = ["Cat", "CAT", "{}", ME, 0, `0x${"1".repeat(64)}`, 1n, WOKB, 100, 0n];
    for (const [i, v] of Object.entries(over)) args[Number(i)] = v;
    return { account: ME, chain, address: CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "launchQuoted", args, value };
  };
  guard.checkCall(request(), intent, {});
  assert.match(guard.describeCall(request(), intent, {}), /^You send 0\.010000000000000005 OKB, and CAT is created\. Contract: OKPad factory/);
  assert.throws(() => guard.checkCall(request({}, fee + 6n), intent, {}), rule("value"));
  assert.throws(() => guard.checkCall(request({ 3: THIEF }), intent, {}), rule("recipient"));
  assert.throws(() => guard.checkCall(request({ 6: 0n }), intent, {}), rule("min-out"));
  assert.throws(() => guard.checkCall(request({ 7: USDC.address }), intent, {}), rule("mismatch"));
  assert.throws(() => guard.checkCall(request({ 9: 5n }), intent, {}), rule("mismatch"));
  assert.throws(() => guard.checkCall(request({ 8: 501 }), { ...intent, extraTaxBps: 501 }, {}), rule("mismatch"));
  assert.throws(() => guard.checkCall({ ...request(), address: THIEF }, intent, {}), rule("target"));
  // The approval for a first buy in USDC goes to the factory and nowhere else.
  const usdc: LaunchIntent = { ...intent, quote: USDC.address };
  const approve = (spender: Address): TxRequest => ({ account: ME, chain, address: USDC.address, abi: erc20Abi, functionName: "approve", args: [spender, 5n] });
  guard.checkCall(approve(CURRENT_SUITE.factory), { kind: "approve", amount: 5n, for: usdc }, {});
  assert.throws(() => guard.checkCall(approve(ROUTER), { kind: "approve", amount: 5n, for: usdc }, {}), rule("approval"));
});

test("claims and collections: our contracts, our tokens, no OKB attached", () => {
  const collect: TxRequest = { account: ME, chain, address: CURRENT_SUITE.lpLocker, abi: lpLockerAbi, functionName: "collectFeesForToken", args: [TOKEN] };
  const on = facts({ quote: WOKB, tax: 0 });
  guard.checkCall(collect, { kind: "collect-fees", token: TOKEN }, on);
  assert.throws(() => guard.checkCall(collect, { kind: "collect-fees", token: TOKEN }, {}), rule("provenance"));
  assert.throws(() => guard.checkCall({ ...collect, address: THIEF }, { kind: "collect-fees", token: TOKEN }, on), rule("target"));
  assert.throws(() => guard.checkCall({ ...collect, value: 1n }, { kind: "collect-fees", token: TOKEN }, on), rule("value"));

  const claim: TxRequest = { account: ME, chain, address: CURRENT_SUITE.feeRouter, abi: feeRouterAbi, functionName: "claimCreatorFeesQuote", args: [USDC.address] };
  guard.checkCall(claim, { kind: "claim-fees", quote: USDC.address }, {});
  assert.throws(() => guard.checkCall({ ...claim, address: THIEF }, { kind: "claim-fees", quote: USDC.address }, {}), rule("target"));
  assert.throws(() => guard.checkCall({ ...claim, args: [THIEF] }, { kind: "claim-fees", quote: THIEF }, {}), rule("mismatch"));

  const dividends: TxRequest = { account: ME, chain, address: POOL, abi: holderDividendPoolAbi, functionName: "claim" };
  guard.checkCall(dividends, { kind: "claim-dividends" }, { poolSuite: CURRENT_SUITE });
  assert.throws(() => guard.checkCall(dividends, { kind: "claim-dividends" }, {}), rule("provenance"));
  // No referral contract is live, so nothing may be sent for one.
  assert.throws(() => guard.checkCall({ ...dividends, address: THIEF }, { kind: "bind-referrer", referrer: ME }, {}), rule("target"));
});

// ---- the whole path, with a wallet that records what it is asked

const revert = Object.assign(new Error("reverted"), { name: "ContractFunctionRevertedError" });
type World = { launchedBy: Address | null; quote: Address; tax: number; code: Hex; poolOf: Address; fail: boolean };
function world(over: Partial<World> = {}) {
  const w: World = { launchedBy: CURRENT_SUITE.factory, quote: WOKB, tax: 0, code: "0x6001", poolOf: POOL, fail: false, ...over };
  const client = {
    readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      if (w.fail) throw new Error("fetch failed");
      if (functionName === "getTokenInfo") {
        if (address !== w.launchedBy) throw revert;
        return { token: args![0], symbol: "CAT", quote: w.quote, extraTaxBps: w.tax, createdAt: 1n };
      }
      if (functionName === "launchToken") return TOKEN;
      if (functionName === "poolOf") return w.poolOf;
      throw revert;
    },
    getCode: async () => w.code,
    getBlock: async () => ({ timestamp: NOW }),
  };
  const wallet = { chainId: 196, accounts: [ME] as Address[], sent: [] as TxRequest[] };
  const walletClient = {
    getChainId: async () => wallet.chainId,
    getAddresses: async () => wallet.accounts,
    request: async () => assert.fail("not used"),
    writeContract: async (request: TxRequest) => {
      wallet.sent.push(request);
      return "0xabc";
    },
  };
  return { wallet, client, options: { walletClient: walletClient as never, account: ME, client: client as never } };
}
// The guard remembers tokens and code it has checked, so each case uses its own token.
let next = 0x9000;
const freshToken = () => `0x${(next++).toString(16).padStart(40, "0")}` as Address;
const tokenTrade = (token: Address) => {
  const route = ROUTES[0]!;
  return { intent: { ...intentFor(route), token }, request: requestFor(route, { token }) };
};

test("an honest trade reaches the wallet once, after its summary", async () => {
  const { wallet, options } = world();
  const { intent, request } = tokenTrade(freshToken());
  const seen: string[] = [];
  await guard.guarded({ ...options, onConfirm: (line) => { assert.equal(wallet.sent.length, 0); seen.push(line); } }, intent).writeContract(request);
  assert.equal(wallet.sent.length, 1);
  assert.match(seen[0]!, /get at least/);
});

test("nothing is sent for a token we did not launch, or when the chain can't be read", async () => {
  for (const [over, name] of [[{ launchedBy: null }, "provenance"], [{ fail: true }, "unread"]] as const) {
    const { wallet, options } = world(over);
    const { intent, request } = tokenTrade(freshToken());
    await assert.rejects(guard.guarded(options, intent).writeContract(request), rule(name));
    assert.equal(wallet.sent.length, 0);
  }
});

test("nothing is sent when the wallet is on another chain or account, or the price is old", async () => {
  const { intent, request } = tokenTrade(freshToken());
  const wrongChain = world();
  wrongChain.wallet.chainId = 1;
  await assert.rejects(guard.guarded(wrongChain.options, intent).writeContract(request), rule("chain"));
  const wrongAccount = world();
  wrongAccount.wallet.accounts = [THIEF];
  await assert.rejects(guard.guarded(wrongAccount.options, intent).writeContract(request), rule("account"));
  const old = world();
  await assert.rejects(guard.guarded(old.options, { ...intent, quotedAt: Date.now() - 61_000 }).writeContract(request), rule("stale-price"));
  await assert.rejects(guard.guarded(old.options, { ...intent, quotedAt: Number.NaN }).writeContract(request), rule("stale-price"));
  await assert.rejects(guard.guarded(old.options, intent).writeContract({ ...request, account: THIEF }), rule("account"));
  for (const each of [wrongChain, wrongAccount, old]) assert.equal(each.wallet.sent.length, 0);
});

test("switching account or network while the checks run stops the request", async () => {
  const { intent, request } = tokenTrade(freshToken());
  const { wallet, options, client } = world();
  const read = client.readContract;
  client.readContract = async (call) => {
    wallet.chainId = 1;
    return read(call);
  };
  await assert.rejects(guard.guarded(options, intent).writeContract(request), rule("chain"));

  const other = world();
  setGuardSession(ME);
  const readOther = other.client.readContract;
  other.client.readContract = async (call) => {
    setGuardSession(THIEF);
    return readOther(call);
  };
  try {
    await assert.rejects(guard.guarded(other.options, tokenTrade(freshToken()).intent).writeContract(request), (error: unknown) => error instanceof guard.TxGuardError);
    const third = tokenTrade(freshToken());
    await assert.rejects(guard.guarded(other.options, third.intent).writeContract(third.request), rule("account"));
  } finally {
    setGuardSession(undefined);
  }
  assert.equal(wallet.sent.length + other.wallet.sent.length, 0);
});

test("a dividend pool counts only when our factory names it", async () => {
  const request: TxRequest = { account: ME, chain, address: POOL, abi: holderDividendPoolAbi, functionName: "claim" };
  const good = world();
  await guard.guarded(good.options, { kind: "claim-dividends" }).writeContract(request);
  assert.equal(good.wallet.sent.length, 1);
  const fake = world({ poolOf: THIEF });
  await assert.rejects(guard.guarded(fake.options, { kind: "claim-dividends" }).writeContract(request), rule("provenance"));
  assert.equal(fake.wallet.sent.length, 0);
});

test("code: an empty, changed or unlisted contract is refused once hashes are filled in", async () => {
  const at = THIEF.toLowerCase();
  const client = (code: Hex | undefined) => ({ getCode: async () => code }) as never;
  const pins = { [at]: keccak256("0x6001") };
  await guard.checkCode(client("0x6001"), THIEF, pins, new Set());
  await guard.checkCode(client("0x6001"), THIEF, {}, new Set());
  await assert.rejects(guard.checkCode(client("0x6002"), THIEF, pins, new Set()), rule("code"));
  await assert.rejects(guard.checkCode(client("0x6001"), ROUTER, pins, new Set()), rule("code"));
  await assert.rejects(guard.checkCode(client("0x"), THIEF, {}, new Set()), rule("code"));
  await assert.rejects(guard.checkCode(client(undefined), THIEF, pins, new Set()), rule("code"));
  const down = { getCode: async () => { throw new Error("fetch failed"); } } as never;
  await assert.rejects(guard.checkCode(down, THIEF, pins, new Set()), rule("unread"));
});

test("once any code hash is pinned, every contract the site uses must be", () => {
  assert.ok(Object.keys(SHIPPED_PINS).length > 0, "the code check must stay on");
  for (const { name, address } of guard.pinnedContracts()) {
    assert.match(SHIPPED_PINS[address.toLowerCase()] ?? "", /^0x[0-9a-f]{64}$/, `${name}: run scripts/pin-code-hashes.mjs again`);
  }
});

test("a tab from before a contract change is told apart from an unreachable site", async () => {
  const answer = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as typeof fetch;
  assert.equal(await siteVersionState(answer({}, false), true), "unknown");
  assert.equal(await siteVersionState((async () => { throw new Error("offline"); }) as typeof fetch, true), "unknown");
  assert.equal(await siteVersionState(answer({ contracts: "0xother" }), true), "old");
  assert.match(SITE_CONTRACTS_ID, /^0x[0-9a-f]{16}$/);
});

test("signatures: every message names the site and its time, and nothing else can be signed", async () => {
  const now = Date.now();
  const token = "0x00000000000000000000000000000000000000A1";
  // lib/comments.ts can't be loaded by Node as it is, so its format is checked in the source.
  const comments = readFileSync(new URL("../comments.ts", import.meta.url), "utf8");
  assert.match(comments, /"OKPad Token Thesis",\n\s+`Domain: \$\{COMMENTS_DOMAIN\}`,/);
  assert.match(comments, /COMMENTS_DOMAIN = "okpad\.family"/);
  const messages = [
    `OKPad Token Thesis\nDomain: okpad.family\nToken: ${token}\nAuthor: ${ME}\nTimestamp: ${now}\nNonce: abcdefgh\n\nDomain: evil.example`,
    buildModerationMessage({ action: "hide", tokenAddress: token, timestamp: now, nonce: "abcdefgh" }),
    buildReferralCodeSignMessage({ address: ME, code: "cats", issuedAt: now }),
    profile.ownershipMessage(ME, now),
  ];
  for (const message of messages) {
    guard.checkMessage(message, now);
    assert.throws(() => guard.checkMessage(message, now + 6 * 60_000), rule("message"));
    assert.throws(() => guard.checkMessage(message.replace("Domain: okpad.family", "Domain: evil.example"), now), rule("message"));
  }
  for (const bad of ["", `0x${"1".repeat(64)}`, "Sign in to evil.example", `OKPad\nDomain: okpad.family\nTimestamp: ${now}`]) assert.throws(() => guard.checkMessage(bad, now), rule("message"));

  let asked = 0;
  const wallet = { signMessage: async () => { asked += 1; return "0x1" as Hex; } } as never;
  await guard.signOkpadMessage(wallet, ME, messages[3]!);
  setGuardSession(THIEF);
  await assert.rejects(guard.signOkpadMessage(wallet, ME, messages[3]!), rule("account"));
  setGuardSession(undefined);
  assert.equal(asked, 1);
});

test("a profile is verified only by its own ownership message", () => {
  assert.equal(profile.isOwnershipMessage(profile.ownershipMessage(ME), ME), true);
  assert.equal(profile.isOwnershipMessage(profile.ownershipMessage(THIEF), ME), false);
  assert.equal(profile.isOwnershipMessage("anything else the wallet once signed", ME), false);
  assert.equal(profile.isOwnershipMessage(undefined, ME), false);
});

test("a ticker with odd characters does not stop its holders from selling", () => {
  const sell = ROUTES[6]!;
  for (const raw of ["CAT", "  C\u200bAT ", "A".repeat(12) + "\u{1F408}".repeat(12), "\u200b", "e" + "\u0301".repeat(9)]) {
    const on = facts(sell);
    on.launched!.info.symbol = raw;
    for (const shown of [raw, cleanDisplayText(raw, 20) || "TOKEN"]) guard.checkCall(requestFor(sell), { ...intentFor(sell), symbol: shown }, on);
  }
});
