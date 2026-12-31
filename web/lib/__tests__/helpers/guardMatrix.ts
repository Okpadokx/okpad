/**
 * Every kind of transaction OKPad sends, run through the site's own code against one generation of
 * contracts: honest ones must reach the wallet byte for byte, and no tampered one may.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeFunctionData, keccak256, type Address, type Hex } from "viem";
import type { ProtocolSuite } from "../../suites.ts";
import type { GuardIntent, LaunchIntent, TxRequest } from "../../txGuard.ts";

export async function runGuardMatrix(name: string, pick: (suites: typeof import("../../suites.ts")) => ProtocolSuite, lane: number) {
  const { GuardChain, tokensOf, ME, THIEF, WOKB, ROUTER, USDC, HELD, CHAIN_TIME } = await import("./guardChain.ts");
  const suites = await import("../../suites.ts");
  const { guarded, TxGuardError, pinnedContracts } = await import("../../txGuard.ts");
  const { executeTrade, quoteTrade, computeMinAmountOut, tradeCall } = await import("../../trade.ts");
  const { claimCreatorBalances, collectPoolFees } = await import("../../creatorClaims.ts");
  const { claimWalletDividends } = await import("../../earningsReads.ts");
  const { syncDividendPoolRewards } = await import("../../dividends.ts");
  const { getPublicClient } = await import("../../rpc.ts");
  const { SITE_CONTRACTS_ID } = await import("../../siteVersion.ts");
  const { erc20Abi, launchpadAbi, lpLockerAbi, feeRouterAbi, holderDividendPoolAbi, swapRouterAbi } = await import("../../abi.ts");
  const suite = pick(suites);
  (await import("./standInCode.ts")).pinStandInCode((address) => `0x60${address.slice(2).toLowerCase()}` as Hex);

  let lanes = lane * 0x100;
  /** A fresh chain with fresh addresses, because the guard remembers what it has read. */
  function start() {
    const tokens = tokensOf(suite, (lanes += 1));
    const chain = new GuardChain(suites.ALL_SUITES, Object.values(tokens));
    chain.contractsId = SITE_CONTRACTS_ID;
    globalThis.fetch = chain.fetch as typeof fetch;
    return { chain, tokens, walletClient: chain.wallet() };
  }
  type World = ReturnType<typeof start>;
  type Kind = keyof World["tokens"];

  async function trade(world: World, kind: Kind, side: "buy" | "sell", payWithOkb: boolean, amountIn: bigint, over: Record<string, unknown> = {}) {
    const row = world.tokens[kind];
    const base = { chainKey: "mainnet" as const, token: row.address, factory: row.suite.factory, quote: row.quote, extraTaxBps: row.tax, side, payWithOkb, amountIn };
    const minOut = computeMinAmountOut(await quoteTrade(base), 100);
    const lines: string[] = [];
    const args = { ...base, account: ME, minOut, slippageBps: 100, symbol: row.symbol, quoteDecimals: row.quoteDecimals, ...over };
    await executeTrade({ ...args, walletClient: world.walletClient, onStep: (step) => { if (step.detail) lines.push(step.detail); } });
    return { lines, minOut, call: tradeCall({ ...args, deadline: CHAIN_TIME + 600n }) };
  }
  const refused = (rule: string) => (error: unknown) => {
    assert.ok(error instanceof TxGuardError, String(error));
    assert.equal(error.rule, rule, error.message);
    assert.match(error.message, /Nothing was sent|nothing was sent|tell us|isn't a message/);
    return true;
  };

  const TRADES: [Kind, boolean, string][] = [
    ["plain", true, "OKB pair"], ["dividends", true, "holder dividends"], ["tax", true, "taxed, OKB pair"], ["usdc", false, "USDC pair paid in USDC"],
    ["usdc", true, "USDC pair paid in OKB, two steps"], ["btc", true, "xBTC pair paid in OKB, three steps"], ["usdcTax", false, "taxed, USDC pair"],
  ];

  for (const [kind, okb, what] of TRADES) {
    test(`${name}: buy and sell 100%, ${what}: the wallet gets exactly the trade on the screen`, async () => {
      for (const side of ["buy", "sell"] as const) {
        const world = start();
        const row = world.tokens[kind];
        const amount = side === "sell" ? HELD : okb ? 10n ** 17n : 5_000_000n;
        const { lines, call } = await trade(world, kind, side, okb, amount);
        const [last, approval] = [world.chain.asked.at(-1)!, world.chain.asked.length > 1 ? world.chain.asked[0]! : null];
        assert.equal(last.to.toLowerCase(), (row.tax ? suite.taxRouter : ROUTER).toLowerCase());
        assert.equal(last.data, encodeFunctionData(call.call as never));
        assert.equal(last.value, side === "buy" && (okb || row.quote === WOKB) ? amount : 0n);
        const spends = side === "sell" ? row.address : okb ? null : row.quote;
        assert.equal(world.chain.asked.length, spends ? 2 : 1);
        if (spends) {
          assert.equal(approval!.to.toLowerCase(), spends.toLowerCase());
          assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: approval!.data }).args, [row.tax ? suite.taxRouter : ROUTER, amount]);
        }
        assert.match(lines.at(-1)!, /^You send .+ and get at least /);
      }
    });
  }

  test(`${name}: an old approval is cleared first, and all three requests pass`, async () => {
    const world = start();
    world.chain.allowances.set(`${world.tokens.plain.address.toLowerCase()}:${ROUTER.toLowerCase()}`, 5n);
    await trade(world, "plain", "sell", true, HELD);
    const amounts = world.chain.asked.slice(0, 2).map((ask) => decodeFunctionData({ abi: erc20Abi, data: ask.data }).args![1]);
    assert.deepEqual(amounts, [0n, HELD]);
    assert.equal(world.chain.asked.length, 3);
  });

  test(`${name}: collect fees, claim fees in OKB and USDC, claim and sync dividends`, async () => {
    const world = start();
    const { chain, tokens, walletClient } = world;
    const ctx = { chainKey: "mainnet" as const, client: getPublicClient("mainnet") as never, walletClient, account: ME };
    await collectPoolFees(ctx, { address: tokens.plain.address, factory: suite.factory });
    await claimCreatorBalances(ctx, [
      { suite, quote: null, symbol: "OKB", decimals: 18, amount: 1n },
      { suite, quote: USDC.address, symbol: "USDC", decimals: 6, amount: 1n },
    ]);
    await claimWalletDividends({ chainKey: "mainnet", walletClient, account: ME, pool: tokens.dividends.dividendPool! });
    await syncDividendPoolRewards({ chainKey: "mainnet", walletClient, account: ME, pool: tokens.dividends.dividendPool! });
    assert.deepEqual(chain.asked.map((ask) => [ask.to.toLowerCase(), ask.data, ask.value]), [
      [suite.lpLocker.toLowerCase(), encodeFunctionData({ abi: lpLockerAbi, functionName: "collectFeesForToken", args: [tokens.plain.address] }), 0n],
      [suite.feeRouter.toLowerCase(), encodeFunctionData({ abi: feeRouterAbi, functionName: "claimCreatorFees" }), 0n],
      [suite.feeRouter.toLowerCase(), encodeFunctionData({ abi: feeRouterAbi, functionName: "claimCreatorFeesQuote", args: [USDC.address] }), 0n],
      [tokens.dividends.dividendPool!.toLowerCase(), encodeFunctionData({ abi: holderDividendPoolAbi, functionName: "claim" }), 0n],
      [tokens.dividends.dividendPool!.toLowerCase(), encodeFunctionData({ abi: holderDividendPoolAbi, functionName: "syncRewards" }), 0n],
    ]);
  });

  const FEE = 10n ** 16n;
  const launch = (over: Partial<LaunchIntent> = {}, args: Record<number, unknown> = {}, value?: bigint) => {
    const intent: LaunchIntent = { kind: "launch", name: "Night Market", symbol: "NIGHT", quote: WOKB, buyAmount: 0n, feeRecipient: "0x0000000000000000000000000000000000000000", extraTaxBps: 0, ...over };
    const okb = intent.quote === WOKB;
    const list: unknown[] = [intent.name, intent.symbol, "{}", intent.feeRecipient, 0, `0x${"1".repeat(64)}`, intent.buyAmount > 0n ? 1n : 0n, intent.quote, intent.extraTaxBps, okb ? 0n : intent.buyAmount];
    for (const [i, v] of Object.entries(args)) list[Number(i)] = v;
    const request: TxRequest = { account: ME, chain: { id: 196 }, address: suites.CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "launchQuoted", args: list, value: value ?? FEE + (okb ? intent.buyAmount : 0n) };
    return { intent, request };
  };
  const LAUNCHES: [string, Partial<LaunchIntent>][] = [
    ["plain", {}], ["first buy", { buyAmount: 10n ** 18n }], ["fees to another wallet", { feeRecipient: THIEF }], ["tax", { extraTaxBps: 500 }],
    ["dividends", { feeRecipient: suites.CURRENT_SUITE.dividendFactory }], ["USDC pair", { quote: USDC.address }], ["USDC pair with first buy", { quote: USDC.address, buyAmount: 25_000_000n }],
  ];
  if (!suite.legacy) {
    test(`${name}: every kind of launch reaches the wallet unchanged`, async () => {
      for (const [what, over] of LAUNCHES) {
        const { chain, walletClient } = start();
        const { intent, request } = launch(over);
        if (intent.quote !== WOKB && intent.buyAmount > 0n) {
          await guarded({ walletClient, account: ME }, { kind: "approve", amount: intent.buyAmount, for: intent }).writeContract({ account: ME, chain: { id: 196 }, address: intent.quote, abi: erc20Abi, functionName: "approve", args: [suite.factory, intent.buyAmount] });
        }
        await guarded({ walletClient, account: ME }, intent).writeContract(request);
        const sent = chain.asked.at(-1)!;
        assert.equal(sent.to.toLowerCase(), suite.factory.toLowerCase(), what);
        assert.equal(sent.data, encodeFunctionData({ abi: launchpadAbi, functionName: "launchQuoted", args: request.args } as never), what);
        assert.equal(sent.value, request.value, what);
      }
    });
  }

  // ---- tampering, one row per rule, each on a transaction that would pass without it

  const swap = (world: World, kind: Kind, side: "buy" | "sell", okb: boolean, over: Record<string, unknown> = {}, intentOver: Record<string, unknown> = {}) => {
    const row = world.tokens[kind];
    const base = { chainKey: "mainnet" as const, account: ME, token: row.address, factory: row.suite.factory, quote: row.quote, extraTaxBps: row.tax, side, payWithOkb: okb, amountIn: 1_000_000n, minOut: 900n, deadline: CHAIN_TIME + 600n };
    const { call } = tradeCall({ ...base, ...over });
    const intent = { kind: "trade", side, token: row.address, symbol: row.symbol, quote: row.quote, quoteDecimals: row.quoteDecimals, extraTaxBps: row.tax, payWithOkb: okb, amountIn: 1_000_000n, minOut: 900n, quotedAt: Date.now(), ...intentOver } as GuardIntent;
    return { intent, request: { ...call, account: ME, chain: { id: 196 } } as TxRequest };
  };
  const approve = (world: World, spender: Address, amount: bigint, to?: Address) => {
    const { intent } = swap(world, "plain", "sell", true);
    return { intent: { kind: "approve", amount, for: intent } as GuardIntent, request: { account: ME, chain: { id: 196 }, address: to ?? world.tokens.plain.address, abi: erc20Abi, functionName: "approve", args: [spender, amount] } as TxRequest };
  };
  /** The swap inside a router call, with some of its values changed. */
  const withParams = (request: TxRequest, over: Record<string, unknown>) => {
    const { functionName, args } = decodeFunctionData({ abi: swapRouterAbi, data: (request.args![1] as Hex[])[0]! });
    return encodeFunctionData({ abi: swapRouterAbi, functionName, args: [{ ...(args[0] as object), ...over }] } as never) as Hex;
  };
  /** The same swap sent straight to the router, the way the site did before trades had a time limit. */
  const bare = (made: { intent: GuardIntent; request: TxRequest }) => {
    const { functionName, args } = decodeFunctionData({ abi: swapRouterAbi, data: (made.request.args![1] as Hex[])[0]! });
    return change(made, { functionName, args });
  };
  const OLD_MULTICALL = [{ type: "function", name: "multicall", stateMutability: "payable", inputs: [{ name: "data", type: "bytes[]" }], outputs: [{ type: "bytes[]" }] }] as const;
  type Tamper = (world: World) => { intent: GuardIntent; request: TxRequest };
  const change = (made: { intent: GuardIntent; request: TxRequest }, over: Partial<TxRequest>) => ({ intent: made.intent, request: { ...made.request, ...over } });
  const TAMPERED: [string, string, Tamper][] = [
    ["chain", "a request for another chain", (w) => change(swap(w, "plain", "buy", true), { chain: { id: 1 } })],
    ["chain", "a wallet on another chain", (w) => { w.chain.chainId = 1; return swap(w, "plain", "buy", true); }],
    ["target", "an unknown target", (w) => change(swap(w, "plain", "buy", true), { address: THIEF })],
    ["target", "an unknown target for a taxed sale", (w) => change(swap(w, "tax", "sell", true), { address: THIEF })],
    ["function", "a function that is not on the list", (w) => change(swap(w, "plain", "sell", true), { abi: swapRouterAbi, functionName: "unwrapWETH9", args: [1n, ME] })],
    ["function", "a buy in place of a taxed sale", (w) => change(swap(w, "tax", "sell", true), { functionName: "buyWithQuote" })],
    ["function", "another locker call in place of collecting fees", (w) => ({ intent: { kind: "collect-fees", token: w.tokens.plain.address }, request: { account: ME, chain: { id: 196 }, address: suite.lpLocker, abi: lpLockerAbi, functionName: "swapPendingTokenFees", args: [w.tokens.plain.address, 1n, 0n] } })],
    ["function", "a treasury claim in place of a creator claim", () => ({ intent: { kind: "claim-fees", quote: null }, request: { account: ME, chain: { id: 196 }, address: suite.feeRouter, abi: feeRouterAbi, functionName: "claimTreasuryFees" } })],
    ["function", "a sync in place of a dividend claim", (w) => ({ intent: { kind: "claim-dividends" }, request: { account: ME, chain: { id: 196 }, address: w.tokens.dividends.dividendPool!, abi: holderDividendPoolAbi, functionName: "syncRewards" } })],
    ["provenance", "a factory answer that is blank", (w) => { w.chain.blankInfo = true; return swap(w, "plain", "sell", true); }],
    ["function", "a token transfer in place of an approval", (w) => change(approve(w, ROUTER, 1_000_000n), { abi: [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [] }], functionName: "transfer" })],
    ["approval", "an unlimited approval", (w) => approve(w, ROUTER, 2n ** 256n - 1n)],
    ["approval", "an approval one unit too large", (w) => approve(w, ROUTER, 1_000_001n)],
    ["approval", "an approval to a stranger", (w) => approve(w, THIEF, 1_000_000n)],
    ["approval", "an approval to the wrong contract of ours", (w) => approve(w, suite.taxRouter, 1_000_000n)],
    ["recipient", "a buy that pays someone else", (w) => swap(w, "plain", "buy", true, { account: THIEF })],
    ["recipient", "a sale that pays someone else", (w) => swap(w, "usdc", "sell", true, { account: THIEF })],
    ["value", "more OKB than the screen shows", (w) => change(swap(w, "plain", "buy", true), { value: 1_000_001n })],
    ["value", "OKB attached to a sale", (w) => change(swap(w, "tax", "sell", true), { value: 1n })],
    ["min-out", "a minimum of 1", (w) => swap(w, "plain", "buy", true, { minOut: 1n })],
    ["min-out", "a minimum of 1 on a taxed sale", (w) => swap(w, "tax", "sell", true, { minOut: 1n })],
    ["min-out", "no minimum at all", (w) => { const made = swap(w, "plain", "buy", true, {}, { minOut: 0n }); return change(made, { args: [CHAIN_TIME + 600n, [withParams(made.request, { amountOutMinimum: 0n })]] }); }],
    ["deadline", "a trade without an end", (w) => swap(w, "plain", "buy", true, { deadline: 2n ** 256n - 1n })],
    ["deadline", "a time limit longer than the site asks for", (w) => swap(w, "usdc", "sell", false, { deadline: CHAIN_TIME + 901n })],
    ["deadline", "a time limit that has passed", (w) => swap(w, "plain", "sell", true, { deadline: CHAIN_TIME - 1n })],
    ["deadline", "a time limit too short to confirm", (w) => swap(w, "btc", "buy", true, { deadline: CHAIN_TIME + 119n })],
    ["function", "a trade outside the router's time limit", (w) => bare(swap(w, "plain", "buy", true))],
    ["function", "the router's call without a time limit", (w) => { const made = swap(w, "plain", "sell", true); return change(made, { abi: OLD_MULTICALL, args: [made.request.args![1]] }); }],
    ["function", "a second swap behind the first", (w) => { const made = swap(w, "plain", "buy", true); const [first] = made.request.args![1] as Hex[]; return change(made, { args: [CHAIN_TIME + 600n, [first, first]] }); }],
    ["function", "no steps at all", (w) => change(swap(w, "plain", "buy", true), { args: [CHAIN_TIME + 600n, []] })],
    ["function", "a sale that leaves the OKB in the router", (w) => { const made = swap(w, "plain", "sell", true); return change(made, { args: [CHAIN_TIME + 600n, (made.request.args![1] as Hex[]).slice(0, 1)] }); }],
    ["function", "a call wrapped once more", (w) => { const made = swap(w, "plain", "buy", true); return change(made, { args: [CHAIN_TIME + 600n, [encodeFunctionData(made.request as never)]] }); }],
    ["function", "spare bytes behind a step", (w) => { const made = swap(w, "plain", "buy", true); const [first] = made.request.args![1] as Hex[]; return change(made, { args: [CHAIN_TIME + 600n, [`${first}deadbeef` as Hex]] }); }],
    ["mismatch", "another amount inside the wrapped call", (w) => { const made = swap(w, "plain", "buy", true); return change(made, { args: [CHAIN_TIME + 600n, [withParams(made.request, { amountIn: 999_999n })]] }); }],
    ["mismatch", "a price limit inside the wrapped call", (w) => { const made = swap(w, "usdc", "buy", false); return change(made, { args: [CHAIN_TIME + 600n, [withParams(made.request, { sqrtPriceLimitX96: 5n })]] }); }],
    ["mismatch", "another token inside the wrapped call", (w) => { const made = swap(w, "plain", "buy", true); return change(made, { args: [CHAIN_TIME + 600n, [withParams(made.request, { tokenOut: w.tokens.tax.address })]] }); }],
    ["provenance", "a token our factories never launched", (w) => { w.chain.tokens = w.chain.tokens.filter((row) => row !== w.tokens.plain); return swap(w, "plain", "buy", true); }],
    ["provenance", "a payout contract our factory never made", (w) => ({ intent: { kind: "claim-dividends" }, request: { account: ME, chain: { id: 196 }, address: w.tokens.plain.pool, abi: holderDividendPoolAbi, functionName: "claim" } })],
    ["code", "an address with no code", (w) => { w.chain.code.delete(w.tokens.dividends.suite.lpLocker.toLowerCase()); return { intent: { kind: "collect-fees", token: w.tokens.plain.address }, request: { account: ME, chain: { id: 196 }, address: suite.lpLocker, abi: lpLockerAbi, functionName: "collectFeesForToken", args: [w.tokens.plain.address] } }; }],
  ];
  if (!suite.legacy) TAMPERED.push(
    ["recipient", "a launch that pays creator fees to someone else", () => launch({}, { 3: THIEF })],
    ["value", "a launch that costs more", () => launch({}, {}, FEE + 1n)],
    ["min-out", "a first buy with no minimum", () => launch({ buyAmount: 5n }, { 6: 0n })],
    ["target", "a launch on another factory", () => change(launch(), { address: THIEF })],
    ["mismatch", "a launch with a hidden tax", () => launch({}, { 8: 500 })],
    ["mismatch", "a launch on another pair", () => launch({}, { 7: USDC.address })],
  );
  for (const [rule, what, make] of TAMPERED) {
    test(`${name}: refused: ${what}`, async () => {
      const world = start();
      const { intent, request } = make(world);
      // Pins given, so nothing from an earlier test is remembered for the contract's code.
      const pins = Object.fromEntries(pinnedContracts().map(({ address }) => [address.toLowerCase(), keccak256(`0x60${address.slice(2).toLowerCase()}` as Hex)]));
      await assert.rejects(guarded({ walletClient: world.walletClient, account: ME, pins }, intent).writeContract(request), refused(rule));
      assert.equal(world.chain.asked.length, 0);
    });
  }

  test(`${name}: with code hashes pinned honest calls pass, and changed or unlisted code is refused`, async () => {
    const world = start();
    const { chain, walletClient } = world;
    const pins: Record<string, string> = Object.fromEntries(pinnedContracts().filter(({ address }) => chain.code.has(address.toLowerCase())).map(({ address }) => [address.toLowerCase(), keccak256(chain.code.get(address.toLowerCase())!)]));
    const sale = () => swap(world, "tax", "sell", true);
    const send = (use: Record<string, string>, made = sale()) => guarded({ walletClient, account: ME, pins: use }, made.intent).writeContract(made.request);
    await send(pins);
    assert.equal(chain.asked.length, 1);
    const { [suite.taxRouter.toLowerCase()]: _gone, ...missing } = pins;
    await assert.rejects(send(missing), refused("code"));
    chain.code.set(suite.taxRouter.toLowerCase(), "0x6002");
    await assert.rejects(send(pins), refused("code"));
    // Waiting (no hashes): code only has to be there.
    await send({});
    assert.equal(chain.asked.length, 2);
  });

  test(`${name}: every trade through the router ends ten minutes after X Layer's own time, whatever this device's clock says`, async (t) => {
    const real = Date.now;
    t.after(() => void (Date.now = real));
    Date.now = () => real() + 86_400_000;
    for (const [kind, okb] of [["plain", true], ["usdc", false], ["btc", true]] as const) {
      for (const side of ["buy", "sell"] as const) {
        const world = start();
        world.chain.time = CHAIN_TIME + 5_000n;
        await trade(world, kind, side, okb, side === "sell" ? HELD : 1_000_000n);
        const { functionName, args } = decodeFunctionData({ abi: swapRouterAbi, data: world.chain.asked.at(-1)!.data });
        assert.deepEqual([functionName, args[0]], ["multicall", CHAIN_TIME + 5_600n]);
      }
    }
  });

  test(`${name}: a server that lies about the time can't get a trade past the guard`, async () => {
    const world = start();
    // The page's own reads go to the server; the time limit is read past it, and checked past it.
    world.chain.siteLies = (rpc, answer) => (rpc.method === "eth_getBlockByNumber" ? { ...(answer as object), timestamp: "0xffffffff" } : answer);
    await trade(world, "plain", "buy", true, 1_000_000n);
    const { args } = decodeFunctionData({ abi: swapRouterAbi, data: world.chain.asked[0]!.data });
    assert.equal(args[0], CHAIN_TIME + 600n);
  });

  // ---- failed reads

  test(`${name}: with both public nodes down the wallet's own node is used`, async () => {
    const world = start();
    world.chain.down.nodes = true;
    const { lines } = await trade(world, "plain", "buy", true, 10n ** 17n);
    assert.equal(world.chain.asked.length, 1);
    assert.doesNotMatch(lines.at(-1)!, /OKPad's server/);
  });

  test(`${name}: with the nodes and the wallet's node down a sale still goes through and says so; a buy waits`, async () => {
    for (const kind of ["plain", "tax", "usdc"] as const) {
      const world = start();
      world.chain.down = { nodes: true, site: false, wallet: true };
      const { lines, minOut } = await trade(world, kind, "sell", kind !== "usdc", HELD);
      assert.equal(world.chain.asked.length, 2);
      assert.ok(minOut > 0n);
      assert.match(lines.at(-1)!, /get at least .+checked through OKPad's server/);
      await assert.rejects(trade(world, kind, "buy", kind !== "usdc", 1_000_000n));
      assert.equal(world.chain.asked.length, 2);
    }
  });

  test(`${name}: on that fallback a tampered sale is still refused`, async () => {
    for (const [rule, over, on] of [["recipient", { account: THIEF }, {}], ["min-out", { minOut: 1n }, {}], ["target", {}, { address: THIEF }]] as const) {
      const world = start();
      world.chain.down = { nodes: true, site: false, wallet: true };
      const made = swap(world, "plain", "sell", true, over);
      await assert.rejects(guarded({ walletClient: world.walletClient, account: ME, saleClient: getPublicClient("mainnet") as never }, made.intent).writeContract({ ...made.request, ...on }), refused(rule));
      assert.equal(world.chain.asked.length, 0);
    }
  });

  test(`${name}: with everything down nothing is sent, and the next try works`, async () => {
    const world = start();
    world.chain.down = { nodes: true, site: true, wallet: true };
    const made = swap(world, "plain", "sell", true);
    const options = { walletClient: world.walletClient, account: ME, saleClient: getPublicClient("mainnet") as never };
    await assert.rejects(guarded(options, made.intent).writeContract(made.request), refused("unread"));
    assert.equal(world.chain.asked.length, 0);
    world.chain.down = { nodes: false, site: false, wallet: false };
    await guarded(options, swap(world, "plain", "sell", true).intent).writeContract(made.request);
    assert.equal(world.chain.asked.length, 1);
  });

  test(`${name}: a lying server can't lower the minimum or rename the token's contracts`, async () => {
    const world = start();
    const honest = start();
    const good = await trade(honest, "plain", "buy", true, 10n ** 17n);
    globalThis.fetch = world.chain.fetch as typeof fetch;
    // Every price from the server is a thousandth of the real one.
    world.chain.siteLies = (rpc, answer) => (rpc.method === "eth_call" && typeof answer === "string" && answer.length === 2 + 64 * 4 ? `0x${(BigInt(answer.slice(0, 66)) / 1000n).toString(16).padStart(64, "0")}${answer.slice(66)}` : answer);
    const bad = await trade(world, "plain", "buy", true, 10n ** 17n);
    assert.ok(bad.minOut < good.minOut / 500n, "the page was fooled");
    const [, steps] = decodeFunctionData({ abi: swapRouterAbi, data: world.chain.asked[0]!.data }).args as unknown as [bigint, Hex[]];
    const args = decodeFunctionData({ abi: swapRouterAbi, data: steps[0]! }).args[0] as { amountOutMinimum: bigint };
    assert.ok(args.amountOutMinimum >= good.minOut, "the wallet was not");
  });

  test(`${name}: one tab at a time asks the wallet, and a browser that refuses tab locks still sells`, async () => {
    const shown = globalThis.window as unknown as { navigator?: unknown };
    const withLocks = async (locks: unknown) => {
      shown.navigator = { locks };
      const world = start();
      const { intent, request } = swap(world, "plain", "sell", true);
      const rule = await guarded({ walletClient: world.walletClient, account: ME }, intent).writeContract(request).then(() => null, (error) => (error as { rule?: string }).rule);
      assert.equal(world.chain.asked.length, rule ? 0 : 1);
      return rule;
    };
    type Run = (lock: unknown) => unknown;
    try {
      assert.equal(await withLocks(undefined), null);
      assert.equal(await withLocks({ request: async (_n: string, _o: unknown, run: Run) => run({}) }), null);
      assert.equal(await withLocks({ request: async (_n: string, _o: unknown, run: Run) => run(null) }), "other-tab");
      // Browsers throw this in some private and embedded windows. It used to end the sale.
      assert.equal(await withLocks({ request: async () => { throw new DOMException("denied", "SecurityError"); } }), null);
    } finally {
      delete shown.navigator;
    }
  });

  test(`${name}: extra fields and later changes never reach the wallet`, async () => {
    const world = start();
    const { intent, request } = swap(world, "plain", "buy", true);
    const data = encodeFunctionData(request as never);
    const steps = request.args![1] as Hex[];
    const sending = guarded({ walletClient: world.walletClient, account: ME }, intent).writeContract({ ...request, dataSuffix: "0xdeadbeef", authorizationList: [{ address: THIEF }], nonce: 7 } as never);
    steps[0] = withParams(request, { recipient: THIEF });
    await sending;
    const sent = world.chain.asked[0]!;
    assert.equal(sent.data, data);
    assert.equal(sent.raw.nonce, undefined);
    assert.equal(sent.raw.authorizationList, undefined);
  });
}
