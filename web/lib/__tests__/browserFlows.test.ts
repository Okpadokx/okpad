/** Problems found by driving the built site in a browser against a local X Layer with the real contracts. */
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPublicClient, custom, fallback, http } from "viem";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: {
    mocks: {
      "@/components/WalletSession": ["useWalletSession"],
      "@/components/useSiteControl": ["useSiteControl"],
      "@/lib/receipts": ["waitForSuccessfulReceipt"],
      "@/lib/rpc": ["getPublicClient"],
      "@/lib/trade": ["computeMinAmountOut", "computePriceImpactBps", "executeTrade", "MAX_SLIPPAGE_PCT", "MIN_SLIPPAGE_PCT", "parseSlippageBps", "quoteTrade", "readHopSpotQuotePerOkb", "readPoolSpotPrice"],
    },
  },
});
const store = new Map<string, string>();
const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
const load = (path: string) => import(path) as Promise<Record<string, never>>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const E = 10n ** 18n;

test("the creator's share of the supply is shown in percent, not a hundred times too high", async (t) => {
  const { CreatorHoldings, fmtShare } = await load("../../components/CreatorHoldings.tsx");
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const held = (32_258_452n * E).toString();
  globalThis.fetch = (async () =>
    Response.json({ boughtAtLaunch: true, launchBuyTokens: held, launchBuyPaid: "100000000", launchTxHash: null, currentBalance: held, currentShareBps: 322.58, launchBuyShareBps: 322.58, earlyBuyers: null })) as typeof fetch;
  const view = render(CreatorHoldings as (p: object) => unknown, { tokenAddress: "0x1", quoteSymbol: "USDC", quoteDecimals: 6, symbol: "DUCK" });
  t.after(view.unmount);
  await settle();
  const shown = elements(view.tree).flatMap((node) => [text(node), text(node.props.children)]).join(" ");
  assert.match(shown, /32\.26M DUCK \(3\.23% of supply\)/);
  assert.equal((fmtShare as (n: number) => string)(0.5), "<0.01%");
  assert.equal((fmtShare as (n: number) => string)(10_000), "100.00%");
});

test("a read right after the page's own transaction skips the server's short memory", async (t) => {
  const { POST } = (await load("../../app/api/rpc/route.ts")) as unknown as { POST: (r: unknown) => Promise<Response> };
  const { NextRequest } = await load("next/server.js") as unknown as { NextRequest: new (url: string, init: object) => unknown };
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  let balance = 100;
  globalThis.fetch = (async () => Response.json({ jsonrpc: "2.0", id: 1, result: "0x" + balance.toString(16) })) as typeof fetch;
  const ask = async (extra = "") => {
    const response = await POST(
      new NextRequest("https://okpad.family/api/rpc?chain=mainnet" + extra, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x" + "11".repeat(20), data: "0x70a08231" + "00".repeat(32) }, "latest"] }),
      }),
    );
    return Number(((await response.json()) as { result: string }).result);
  };
  assert.equal(await ask(), 100);
  balance = 40; // sold 60
  assert.equal(await ask(), 100, "normal reads are kept for a moment");
  assert.equal(await ask("&fresh=1"), 40);
  assert.equal(await ask(), 40, "and what was kept is replaced");
});

test("the page asks for fresh reads for six seconds after a confirmed transaction, and not before", async (t) => {
  const { ownRpcRules, readFreshFromNow } = await import("../rpcRest.ts");
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const urls: string[] = [];
  globalThis.fetch = (async (input: Request | string | URL) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" });
  }) as typeof fetch;
  let clock = 1_000_000;
  const client = createPublicClient({ transport: http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...ownRpcRules(() => clock) }), cacheTime: 0 });
  await client.getGasPrice();
  readFreshFromNow(clock);
  await client.getGasPrice();
  clock += 6_001;
  await client.getGasPrice();
  assert.deepEqual(urls.map((url) => url.endsWith("&fresh=1")), [false, true, false]);
});

test("waiting for a receipt is what turns fresh reads on", async (t) => {
  const { waitForSuccessfulReceipt } = await import("../receipts.ts");
  const { ownRpcRules } = await import("../rpcRest.ts");
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  let url = "";
  globalThis.fetch = (async (input: Request | string | URL) => {
    url = input instanceof Request ? input.url : String(input);
    return Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" });
  }) as typeof fetch;
  await waitForSuccessfulReceipt({ waitForTransactionReceipt: async () => ({ status: "success" }) } as never, "0x1");
  await createPublicClient({ transport: http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...ownRpcRules() }) }).getGasPrice();
  assert.match(url, /&fresh=1$/);
});

test("the wallet window keeps showing why a connection failed", async (t) => {
  const { default: ConnectModal } = await load("../../components/ConnectModal.tsx");
  const doc = { activeElement: null, body: { nodeType: 1 } };
  const listeners = { addEventListener() {}, removeEventListener() {}, location: { origin: "https://okpad.family", pathname: "/" }, localStorage };
  Object.assign(globalThis, { document: doc, window: listeners, HTMLElement: class {} });
  t.after(() => void delete (globalThis as Record<string, unknown>).document);
  let error = "";
  let cleared = 0;
  // Like the real session: every update makes a new clearConnectError.
  mocks["@/components/WalletSession"] = { useWalletSession: () => ({ detected: [], connectError: error, clearConnectError: () => void ((cleared += 1), (error = "")), connect: async () => {} }) };
  const props = { onClose() {} };
  const view = render(ConnectModal as (p: object) => unknown, props);
  t.after(view.unmount);
  assert.equal(cleared, 1, "an old message goes away when the window opens");
  error = "Connection request rejected in wallet.";
  view.update(props);
  view.update(props);
  assert.equal(cleared, 1);
  assert.equal(error, "Connection request rejected in wallet.");
});

test("a link with an unknown referral code is not a failed request", async () => {
  const { GET } = (await load("../../app/api/referrals/codes/route.ts")) as unknown as { GET: (r: unknown) => Promise<Response> };
  const { NextRequest } = await load("next/server.js") as unknown as { NextRequest: new (url: string) => unknown };
  for (const code of ["nobody", "a b", "0x"]) {
    const response = await GET(new NextRequest("https://okpad.family/api/referrals/codes?code=" + encodeURIComponent(code)));
    assert.equal(response.status, 200, code);
    assert.equal(((await response.json()) as { address: unknown }).address, null);
  }
});

test("the day's totals never say nothing was traded above a list of today's trades", async () => {
  const { seenIn24h } = await import("../tradeFlow.ts");
  const at = (timestamp: number, kind: "buy" | "sell", volumeUsd: number) => ({ txHash: "0x", kind, trader: "0x", tokenAmount: 1, quoteAmount: 1, quoteSymbol: "OKB", volumeUsd, timestamp });
  assert.deepEqual(seenIn24h([at(200_000, "buy", 10), at(199_000, "sell", 5), at(100_000, "buy", 99)], 200_100), { buys: 1, sells: 1, usd: 15 });
  assert.equal(seenIn24h([at(200_000, "buy", 10), at(199_000, "sell", 0)], 200_100).usd, null);
  const { TokenFigures } = await load("../../components/token/TokenFigures.tsx");
  const tree = (TokenFigures as (p: object) => unknown)({ volume24hUsd: 15, txns24h: { buys: 1, sells: 1 }, partial24h: true, holderCount: 2, holderCountComplete: true, top10Pct: "1", paysHolders: false, pool: null });
  const values = elements(tree).map((node) => node.props.value).filter(Boolean);
  assert.deepEqual(values.slice(0, 2), ["$15.00+", "2+"]);
});

test("a trade that was still waiting when the page was reloaded keeps the button busy until it is settled", async (t) => {
  const token = "0x00000000000000000000000000000000000000a1";
  const me = "0x00000000000000000000000000000000000000C1";
  const hash = "0x" + "ab".repeat(32);
  Object.assign(globalThis, { window: { localStorage }, document: { visibilityState: "visible" } });
  const { rememberPendingTrade, readPendingTrade } = await import("../pendingTrade.ts");
  const { TRANSFER_TOPIC } = await import("../tradeReceipt.ts");
  const row = { address: token, symbol: "FOX", pool: token, quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", quoteSymbol: "OKB", quoteDecimals: 18, extraTaxBps: 0, poolQuoteBalance: 1n };
  const never = () => new Promise(() => {});
  let settleTrade!: { ok: (receipt: unknown) => void; fail: (error: Error) => void };
  Object.assign(mocks, {
    "@/components/WalletSession": { useWalletSession: () => ({ account: me, authMode: "injected", detected: [], refreshBalance: async () => {} }) },
    "@/components/useSiteControl": { useSiteControl: () => ({}) },
    "@/lib/rpc": { getPublicClient: () => ({ getBalance: never, readContract: never }) },
    "@/lib/trade": { readPoolSpotPrice: never, readHopSpotQuotePerOkb: never, quoteTrade: never, parseSlippageBps: () => 100, computePriceImpactBps: () => null, computeMinAmountOut: () => 1n },
    "@/lib/receipts": { waitForSuccessfulReceipt: () => new Promise((ok, fail) => (settleTrade = { ok, fail })) },
  });
  const { useTrade } = await load("../../components/token/useTrade.ts");
  type Trade = { stage: string | null; feedback: { tone: string; message: string; txHash?: string } | null };
  const open = () => {
    const view = render(useTrade as (p: object) => Trade, { token: row, chainKey: "mainnet", side: "buy" });
    t.after(view.unmount);
    return view;
  };
  const pending = { hash: hash as `0x${string}`, account: me.toLowerCase(), token, side: "buy" as const, paid: "0.3 OKB", native: true, sentAt: Date.now() };

  rememberPendingTrade(pending);
  const first = open();
  assert.equal(first.tree.stage, "sent");
  assert.match(first.tree.feedback!.message, /last buy of FOX was sent/);
  assert.equal(first.tree.feedback!.txHash, hash);
  const word = (address: string) => "0x" + address.slice(2).toLowerCase().padStart(64, "0");
  settleTrade.ok({ status: "success", transactionHash: hash, logs: [{ address: token, topics: [TRANSFER_TOPIC, word(row.quote), word(me)], data: "0x" + (5n * E).toString(16) }] });
  await settle();
  assert.equal(first.tree.stage, null);
  assert.match(first.tree.feedback!.message, /You received 5(\.0+)? FOX for 0\.3 OKB/);
  assert.equal(readPendingTrade(me, token), null);

  rememberPendingTrade(pending);
  const second = open();
  settleTrade.fail(new Error("Trade failed on X Layer (transaction reverted)."));
  await settle();
  assert.match(second.tree.feedback!.message, /failed on X Layer/);
  assert.equal(readPendingTrade(me, token), null);

  rememberPendingTrade(pending);
  const third = open();
  settleTrade.fail(new Error("Timed out"));
  await settle();
  assert.match(third.tree.feedback!.message, /hasn't confirmed it yet/);
  assert.ok(readPendingTrade(me, token), "still unknown, so the next visit asks again");
  assert.equal(readPendingTrade("0x00000000000000000000000000000000000000C2", token), null, "another wallet");
  assert.equal(readPendingTrade(me, token, Date.now() + 31 * 60_000), null, "old");
});

test("a launch sped up in the wallet links to the transaction that was confirmed", () => {
  const page = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(page, /launch\.finish\(\{ hash: receipt\.transactionHash/);
});

test("one busy page never asks OKPad's RPC for more than it allows", async (t) => {
  const { ownRpcRules } = await import("../rpcRest.ts");
  const { RPC_RATE_LIMIT_MAX_REQUESTS, SlidingWindowIpRateLimiter } = await import("../rpcGuard.ts");
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  let clock = 1_000_000;
  const limiter = new SlidingWindowIpRateLimiter(RPC_RATE_LIMIT_MAX_REQUESTS, 60_000, 10);
  let refused = 0;
  let served = 0;
  globalThis.fetch = (async () => {
    served += 1;
    if (!limiter.allow("me", clock).allowed) refused += 1;
    return Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" });
  }) as typeof fetch;
  const ours = http("https://okpad.family/api/rpc?chain=mainnet", { retryCount: 0, ...ownRpcRules(() => clock) });
  const client = createPublicClient({ transport: fallback([ours, custom({ request: async () => "0x2" })]), cacheTime: 0 });
  // Ten requests a second for three minutes, starting in the middle of one.
  for (let i = 0; i < 1_800; i += 1, clock += 100) await client.getGasPrice();
  assert.equal(refused, 0);
  assert.ok(served > 500, "and it keeps using ours: " + served);
});
