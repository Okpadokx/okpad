/** Site switched to a newer suite: V1.5 tokens must still list, trade and pay out. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { FakeChain } from "./helpers/fakeChain.ts";

const NEW = {
  factory: "0x1600000000000000000000000000000000000001",
  feeRouter: "0x1600000000000000000000000000000000000002",
  lpLocker: "0x1600000000000000000000000000000000000003",
  taxRouter: "0x1600000000000000000000000000000000000004",
  dividendFactory: "0x1600000000000000000000000000000000000005",
} as const;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = NEW.factory;
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = NEW.feeRouter;
process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS = NEW.lpLocker;
process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS = NEW.taxRouter;
process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS = NEW.dividendFactory;
process.env.NEXT_PUBLIC_DEPLOY_BLOCK = "85000000";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const suites = await import("../suites.ts");
const rpc = await import("../rpc.ts");
const claims = await import("../creatorClaims.ts");
const trade = await import("../trade.ts");
const codec = await import("../snapshotCodec.ts");
const cache = await import("../snapshotCache.ts");
const holdings = await import("../creatorHoldings.ts");
const { mergeCollectTokens } = await import("../config.ts");
(await import("./helpers/standInCode.ts")).pinStandInCode(() => "0x6001");
const { QUOTE_ASSETS } = await import("../quotes.ts");

const OLD = suites.V1_5_SUITE;
const CREATOR = "0x00000000000000000000000000000000000000c1" as const;
const OLD_TOKEN = "0x0000000000000000000000000000000000000501" as const;
const NEW_TOKEN = "0x0000000000000000000000000000000000000601" as const;
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
const QUOTER = "0xd1b797d92d87b688193a2b976efc8d577d204343";
const USDC = QUOTE_ASSETS.find((quote) => quote.kind === "usdc")!;

function freshChain() {
  const chain = new FakeChain([
    {
      factory: NEW.factory,
      feeRouter: NEW.feeRouter,
      tokens: [{ address: NEW_TOKEN, pool: "0x0000000000000000000000000000000000000602", creator: CREATOR, symbol: "NEW", createdAt: 200n }],
      creatorFees: 10n ** 18n,
      quoteFees: { [USDC.address.toLowerCase()]: 5_000_000n },
    },
    {
      factory: OLD.factory,
      feeRouter: OLD.feeRouter,
      tokens: [{ address: OLD_TOKEN, pool: "0x0000000000000000000000000000000000000502", creator: CREATOR, symbol: "OLD", createdAt: 100n }],
      creatorFees: 3n * 10n ** 17n,
      quoteFees: { [USDC.address.toLowerCase()]: 2_000_000n },
    },
  ]);
  for (const suite of [NEW, OLD]) for (const at of [suite.lpLocker, suite.taxRouter]) chain.contracts.add(at.toLowerCase());
  globalThis.fetch = chain.fetch as typeof fetch;
  return chain;
}

/** What the transaction guard asks a wallet before it opens. */
const connected = { getChainId: async () => 196, getAddresses: async () => [CREATOR], request: async () => assert.fail("the public nodes answer first") };

/** Wallet and client pair that records contract writes instead of sending them. */
function recorder(options: { failPreflight?: string; rejectWrite?: number } = {}) {
  const writes: { address: string; functionName: string; args: readonly unknown[] }[] = [];
  const reads: { address: string; functionName: string; args: readonly unknown[] }[] = [];
  let prompts = 0;
  const client = {
    simulateContract: async (req: { address: string }) => {
      if (options.failPreflight && req.address.toLowerCase() === options.failPreflight.toLowerCase()) throw new Error("execution reverted");
      return { result: undefined };
    },
    estimateContractGas: async () => 100_000n,
    readContract: async (req: { address: string; functionName: string; args: readonly unknown[] }) => {
      reads.push(req);
      return req.functionName === "allowance" ? 0n : 10n ** 30n;
    },
    waitForTransactionReceipt: async () => ({ status: "success", blockNumber: 91n, logs: [] }),
  };
  const walletClient = {
    ...connected,
    writeContract: async (req: { address: string; functionName: string; args?: readonly unknown[]; gas?: bigint }) => {
      prompts += 1;
      if (options.rejectWrite === prompts) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      assert.equal(req.gas, 130_000n);
      writes.push({ address: req.address, functionName: req.functionName, args: req.args ?? [] });
      return `0x${"a".repeat(64)}`;
    },
  };
  return { writes, reads, ctx: { chainKey: "mainnet" as const, client: client as never, walletClient: walletClient as never, account: CREATOR as Address } };
}

test("registry: V1.5 becomes the one legacy suite and unknown factories are refused", () => {
  assert.deepEqual(suites.ALL_SUITES.map((suite) => suite.label), ["current", "V1.5"]);
  assert.equal(suites.CURRENT_SUITE.lpLocker, NEW.lpLocker);
  assert.equal(suites.CURRENT_SUITE.deployBlock, 85_000_000n);
  assert.equal(suites.suiteForToken({ factory: OLD.factory.toLowerCase() }), OLD);
  assert.equal(suites.suiteForToken({}), suites.CURRENT_SUITE);
  assert.throws(() => suites.suiteForToken({ factory: "0x1700000000000000000000000000000000000001" }), /Reload the page/);
});

test("token list merges both suites, oldest launch first, each tagged with its factory", async () => {
  freshChain();
  const state = await rpc.readLaunchpadState("mainnet");
  assert.deepEqual(
    state.tokens.map((token) => [token.symbol, token.factory]),
    [["OLD", OLD.factory], ["NEW", NEW.factory]],
  );
  assert.equal(state.incompleteSuites, undefined);
});

test("a failing legacy suite keeps current tokens, serves last known legacy tokens and is flagged", async () => {
  const chain = freshChain();
  await rpc.readLaunchpadState("mainnet");
  chain.down.add(OLD.factory.toLowerCase());
  const state = await rpc.readLaunchpadState("mainnet");
  assert.deepEqual(state.tokens.map((token) => token.symbol), ["OLD", "NEW"]);
  assert.deepEqual(state.incompleteSuites, [OLD.factory]);
});

test("a hanging legacy suite does not hold the current suite back", async () => {
  const chain = freshChain();
  chain.hang.add(OLD.factory.toLowerCase());
  const started = Date.now();
  const state = await rpc.readLaunchpadState("mainnet");
  assert.ok(Date.now() - started < 4_000);
  assert.ok(state.tokens.some((token) => token.symbol === "NEW"));
  assert.deepEqual(state.incompleteSuites, [OLD.factory]);
});

test("snapshot API lists both suites and serves a V1.5 token page", async () => {
  freshChain();
  const snapshot = await cache.getLaunchSnapshot("mainnet");
  assert.deepEqual(snapshot.tokens.map((token) => token.symbol), ["OLD", "NEW"]);
  assert.equal("incompleteSuites" in snapshot, false);
  const page = await cache.getTokenSnapshot("mainnet", OLD_TOKEN);
  assert.equal(page.token?.factory, OLD.factory);
  const unknown = await cache.getTokenSnapshot("mainnet", "0x0000000000000000000000000000000000000999");
  assert.equal(unknown.token, null);
});

test("snapshot codec preserves legacy routing even for rows saved before the factory field", async () => {
  freshChain();
  const { tokens } = await rpc.readLaunchpadState("mainnet");
  const json = codec.tokenToJson(tokens[0]);
  assert.equal(codec.tokenFromJson(JSON.parse(JSON.stringify(json))).factory, OLD.factory);
  const { factory: _factory, ...before } = json;
  const row = codec.tokenFromJson(before);
  assert.equal(row.factory, OLD.factory);
  assert.equal(suites.suiteForToken(row), OLD);
  const next = codec.tokenFromJson(codec.tokenToJson(tokens[1]));
  assert.equal(next.factory, NEW.factory);
  assert.equal(suites.suiteForToken(next), suites.CURRENT_SUITE);
  // Never treat an explicitly supplied unrecognized factory as a historical row.
  const unknown = codec.tokenFromJson({ ...json, factory: "0x1700000000000000000000000000000000000001" });
  assert.throws(() => suites.suiteForToken(unknown), /Reload the page/);
});

test("collect list takes the launch factory from the chain when the loaded row lacks it", () => {
  const merged = mergeCollectTokens<{ address: string; factory?: string }>([{ address: OLD_TOKEN }], [{ address: OLD_TOKEN, factory: OLD.factory }]);
  assert.deepEqual(merged, [{ address: OLD_TOKEN, factory: OLD.factory }]);
});

test("claimable totals add up both routers and flag a router that cannot be read", async () => {
  const chain = freshChain();
  const all = await rpc.readCreatorFees("mainnet", CREATOR);
  assert.equal(all.total, 13n * 10n ** 17n);
  assert.equal(all.failed, false);
  assert.match(claims.claimableNote(all)!, /Includes 0\.3 OKB on the V1\.5 contracts/);

  chain.down.add(OLD.feeRouter.toLowerCase());
  const partial = await rpc.readCreatorFees("mainnet", CREATOR);
  assert.equal(partial.total, 10n ** 18n);
  assert.equal(partial.failed, true);
  assert.match(claims.claimableNote(partial)!, /may be too low/);

  chain.down.add(NEW.feeRouter.toLowerCase());
  await assert.rejects(rpc.readCreatorFees("mainnet", CREATOR));
});

test("quote fees come back per router and combine to one row per symbol", async () => {
  freshChain();
  const { rows, failed } = await rpc.readCreatorQuoteFees("mainnet", CREATOR);
  assert.equal(failed, false);
  assert.deepEqual(rows.map((row) => [row.suite.label, row.amount]), [["current", 5_000_000n], ["V1.5", 2_000_000n]]);
  assert.deepEqual(claims.combineQuoteFees(rows), [{ symbol: USDC.symbol, decimals: USDC.decimals, amount: 7_000_000n }]);
});

test("creator fee shares for the leaderboard cover both routers", async () => {
  const chain = freshChain();
  chain.addFeeRouted(NEW.feeRouter, NEW_TOKEN, CREATOR, 7n);
  chain.addFeeRouted(OLD.feeRouter, OLD_TOKEN, CREATOR, 4n);
  const shares = await rpc.readCreatorFeeShares("mainnet", CREATOR);
  assert.deepEqual(new Map(shares.map((row) => [row.token, row.creatorShare])), new Map([[NEW_TOKEN, 7n], [OLD_TOKEN, 4n]]));
});

async function plannedClaims() {
  const [okb, quotes] = await Promise.all([rpc.readCreatorFees("mainnet", CREATOR), rpc.readCreatorQuoteFees("mainnet", CREATOR)]);
  return claims.planCreatorClaims(okb, quotes.rows);
}

test("claims go to each router for its own OKB and quote balances", async () => {
  freshChain();
  const { writes, ctx } = recorder();
  const progress: string[] = [];
  const outcome = await claims.claimCreatorBalances(ctx, await plannedClaims(), (message) => progress.push(message));
  assert.deepEqual(
    writes.map((write) => [write.address, write.functionName, write.args]),
    [
      [NEW.feeRouter, "claimCreatorFees", []],
      [NEW.feeRouter, "claimCreatorFeesQuote", [USDC.address]],
      [OLD.feeRouter, "claimCreatorFees", []],
      [OLD.feeRouter, "claimCreatorFeesQuote", [USDC.address]],
    ],
  );
  const third = progress.filter((line) => /0\.3 OKB claim from the V1\.5 contracts in your wallet \(3 of 4\)/.test(line));
  // Once while checking, once more with what the wallet is about to be asked.
  assert.equal(third.length, 2);
  assert.match(third[1], /Only the network fee leaves your wallet\. Contract: OKPad FeeRouter/);
  const note = claims.claimResultNote(outcome, false);
  assert.equal(note.tone, "success");
  assert.equal(note.message, `Creator fees claimed: 1 OKB and 5 ${USDC.symbol} from the current contracts, 0.3 OKB and 2 ${USDC.symbol} from the V1.5 contracts.`);
});

test("one router failing its checks does not hold back the other, and the message says so", async () => {
  freshChain();
  const { writes, ctx } = recorder({ failPreflight: OLD.feeRouter });
  const outcome = await claims.claimCreatorBalances(ctx, await plannedClaims());
  assert.ok(writes.length === 2 && writes.every((write) => write.address === NEW.feeRouter));
  const note = claims.claimResultNote(outcome, false);
  assert.equal(note.tone, "error");
  assert.match(note.message, /claimed: 1 OKB .* current contracts\. Not claimed yet: 0\.3 OKB .* V1\.5 contracts\./);
});

test("cancelling in the wallet stops further prompts and reports what is left", async () => {
  freshChain();
  const { writes, ctx } = recorder({ rejectWrite: 2 });
  const outcome = await claims.claimCreatorBalances(ctx, await plannedClaims());
  assert.equal(writes.length, 1);
  assert.equal(outcome.skipped.length, 2);
  assert.match(claims.claimResultNote(outcome, false).message, /You cancelled the request in your wallet\.$/);
  const first = recorder({ rejectWrite: 1 });
  await assert.rejects(claims.claimCreatorBalances(first.ctx, await plannedClaims()), /rejected/);
});

test("pool fees are collected through the locker of the token's own suite", async () => {
  freshChain();
  const { writes, ctx } = recorder();
  await claims.collectPoolFees(ctx, { address: OLD_TOKEN, factory: OLD.factory });
  await claims.collectPoolFees(ctx, { address: NEW_TOKEN, factory: NEW.factory });
  assert.deepEqual(writes.map((write) => [write.address, write.args[0]]), [[OLD.lpLocker, OLD_TOKEN], [NEW.lpLocker, NEW_TOKEN]]);
});

test("taxed sells approve and trade through the token's own TaxRouter", async () => {
  for (const [token, factory, router] of [
    [OLD_TOKEN, OLD.factory, OLD.taxRouter],
    [NEW_TOKEN, NEW.factory, NEW.taxRouter],
  ] as const) {
    const details: string[] = [];
    const sent: { to: string; name: string; args: readonly unknown[] }[] = [];
    freshChain();
    const base = globalThis.fetch;
    // Answers for calls the fake chain has no contract for: allowance is 0 and router calls succeed.
    globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { id: number; method: string; params: { to: string; data: Hex }[] };
      const reply = (result: unknown) =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "Content-Type": "application/json" } });
      if (body.method === "eth_estimateGas") return reply("0x186a0");
      if (body.method === "eth_getTransactionReceipt") {
        return reply({ status: "0x1", blockNumber: "0x1", blockHash: `0x${"1".repeat(64)}`, transactionHash: `0x${"a".repeat(64)}`, transactionIndex: "0x0", logs: [], gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", from: CREATOR, to: null, contractAddress: null, logsBloom: "0x", type: "0x0" });
      }
      if (body.method === "eth_call") {
        const { to, data } = body.params[0];
        if (data.startsWith("0xdd62ed3e")) return reply(`0x${"0".repeat(64)}`);
        if (to.toLowerCase() === router.toLowerCase()) return reply(`0x${"0".repeat(63)}1`);
        // Uniswap's quoter: 1,000 out, a price inside the pool's range, no ticks crossed, some gas.
        if (to.toLowerCase() === QUOTER) return reply(encodeAbiParameters([{ type: "uint256" }, { type: "uint160" }, { type: "uint32" }, { type: "uint256" }], [1_000n, 2n ** 96n, 0, 90_000n]));
      }
      return base(input as never, init as never);
    }) as typeof fetch;
    const walletClient = {
      ...connected,
      writeContract: async (req: { address: string; functionName: string; args: readonly unknown[] }) => {
        sent.push({ to: req.address, name: req.functionName, args: req.args });
        return `0x${"a".repeat(64)}`;
      },
    };
    await trade.executeTrade({
      chainKey: "mainnet",
      walletClient: walletClient as never,
      account: CREATOR,
      token,
      factory,
      quote: WOKB,
      extraTaxBps: 200,
      side: "sell",
      payWithOkb: true,
      amountIn: 5n,
      minOut: 1n,
      slippageBps: 100,
      onStep: (step) => step.detail && details.push(step.detail),
    });
    assert.deepEqual(sent, [
      { to: token, name: "approve", args: [router, 5n] },
      { to: router, name: "sellForQuote", args: [token, 5n, 970n] },
    ]);
    // The page promised at least 1. The price read past our server allows 980 after tax, less 1% slippage.
    assert.match(details[0], /take 0\.000000000000000005 (OLD|NEW) and no more\. Contract: OKPad TaxRouter/);
    assert.match(details[1], /and get at least .* OKB\. Contract: OKPad TaxRouter/);
  }
});

test("a taxed trade on an unknown suite is refused before any approval", async () => {
  freshChain();
  await assert.rejects(
    trade.executeTrade({
      chainKey: "mainnet",
      walletClient: { writeContract: async () => assert.fail("must not prompt") } as never,
      account: CREATOR,
      token: OLD_TOKEN,
      factory: "0x1700000000000000000000000000000000000001",
      quote: WOKB,
      extraTaxBps: 200,
      side: "sell",
      payWithOkb: true,
      amountIn: 5n,
      minOut: 1n,
      slippageBps: 100,
    }),
    /Reload the page/,
  );
});

test("creator holdings look a V1.5 token up on its own factory and deploy block", async () => {
  const blocks: bigint[] = [];
  const logAddresses: string[] = [];
  const client = {
    readContract: async (req: { address: string; functionName: string }) => {
      if (req.functionName === "getTokenInfo") {
        if (req.address.toLowerCase() !== OLD.factory.toLowerCase()) throw new Error("UnknownToken");
        return { creator: CREATOR, createdAt: 100n };
      }
      return 1_000n;
    },
    getBlockNumber: async () => OLD.deployBlock + 1_000n,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
      blocks.push(blockNumber);
      return { timestamp: blockNumber - OLD.deployBlock };
    },
    getLogs: async (req: { address: string }) => {
      logAddresses.push(req.address);
      return [];
    },
  };
  const result = await holdings.readCreatorHoldings(client as never, OLD_TOKEN);
  assert.equal(result.creator, CREATOR);
  assert.ok(blocks.every((block) => block >= OLD.deployBlock && block < suites.CURRENT_SUITE.deployBlock));
  assert.deepEqual(logAddresses, [OLD.factory]);
});

test("holder dividends of a V1.5 token resolve through the V1.5 dividend factory", async () => {
  const { resolveDividendPool } = await import("../dividends.ts");
  const pool = "0x0000000000000000000000000000000000000d01" as const;
  freshChain();
  const base = globalThis.fetch;
  const targets: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as { id: number; method: string; params: { to: string }[] };
    if (body.method === "eth_call") {
      targets.push(body.params[0].to.toLowerCase());
      if (body.params[0].to.toLowerCase() === OLD.dividendFactory.toLowerCase()) {
        const result = `0x${pool.slice(2).padStart(64, "0")}`;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "Content-Type": "application/json" } });
      }
    }
    return base(input as never, init as never);
  }) as typeof fetch;
  const resolved = await resolveDividendPool("mainnet", { address: OLD_TOKEN, feeRecipient: pool, factory: OLD.factory });
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.pool, pool);
  assert.ok(!targets.includes(NEW.dividendFactory));
  // The creator pointed the fees at some other contract: whatever it says about itself, it is no pool.
  const fake = await resolveDividendPool("mainnet", { address: OLD_TOKEN, feeRecipient: "0x0000000000000000000000000000000000000bad", factory: OLD.factory });
  assert.deepEqual(fake, { enabled: false, pool: null, deployed: false });
});
