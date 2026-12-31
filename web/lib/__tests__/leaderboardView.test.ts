/** The leaderboard page with answers shaped like the live ones. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: { "@/components/WalletSession": ["useWalletSession"], "@/components/home/hooks": ["useDividendTokens"], "@/lib/rpc": ["readLaunchpadState"], "@/lib/snapshotClient": ["fetchLaunchSnapshot"] } },
});
const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
mocks["@/components/WalletSession"] = { useWalletSession: () => ({ chainKey: "mainnet" }) };
mocks["@/components/home/hooks"] = { useDividendTokens: () => ({ tokens: new Set(), checked: true }) };
const { LeaderboardView } = (await import("../../components/leaderboard/LeaderboardView.tsx" as string)) as { LeaderboardView: (props: object) => unknown };
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const row = (n: number, over: object = {}) => ({
  address: "0x" + n.toString(16).padStart(40, "0"), name: "Token " + n, symbol: "T" + n, creator: "0x" + "c1".repeat(20), metadataURI: "", createdAt: BigInt(n),
  marketCapUsd: 1000, volume24hUsd: 50, priceChange24hPct: 1, txns24h: { buys: 3, sells: 1 }, quote: "", quoteSymbol: "OKB", ...over,
});

/** Shows the page for these tokens and returns a way to read it. */
async function open(t: { after: (fn: () => void) => void }, state: { tokens: object[]; incomplete?: boolean }) {
  mocks["@/lib/snapshotClient"] = { fetchLaunchSnapshot: async () => ({ incomplete: false, ...state }) };
  const view = render(LeaderboardView, {});
  t.after(view.unmount);
  await settle();
  await settle();
  return view;
}
const byTestId = (tree: unknown, id: string) => elements(tree).filter((node) => node.props["data-testid"] === id);

test("a ranking without one set of contracts says so", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = (async () => Response.json({ trades: [] })) as typeof fetch;
  assert.equal(byTestId((await open(t, { tokens: [row(1)] })).tree, "board-incomplete").length, 0);
  const [note] = byTestId((await open(t, { tokens: [row(1)], incomplete: true })).tree, "board-incomplete");
  assert.match(text(note), /couldn't be read just now/);
});

const { mergeTrades, onchainSwapToMarketTrade, parseTradesResponse } = await import("../marketData.ts");
const { CHAINS } = await import("../chains.ts");
const ALICE = "0x" + "aa".repeat(20);
const BOB = "0x" + "bb".repeat(20);
const CAROL = "0x" + "cc".repeat(20);
const WOKB = CHAINS.mainnet.wokb!;

/** One trade the way the price service sends it: numbers as text, a full date, the sender's wallet. */
const listed = (token: string, side: "buy" | "sell", who: string, usd: string, hash: string, minutesAgo: number) => ({
  id: "x-layer_1", type: "trade",
  attributes: {
    block_number: 79_900_000, tx_hash: "0x" + hash.repeat(64), tx_from_address: who, kind: side, volume_in_usd: usd,
    from_token_address: side === "buy" ? WOKB.toLowerCase() : token, to_token_address: side === "buy" ? token : WOKB.toLowerCase(),
    from_token_amount: "1.5", to_token_amount: "250000.25", price_from_in_usd: "50.1", price_to_in_usd: "0.0003", price_from_in_currency_token: "1", price_to_in_currency_token: "0.000006",
    block_timestamp: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  },
});
const people = (tree: unknown) => elements(tree).find((node) => node.props.id === "top-traders")!.props as { rows: { address: string; detail: string; value: string }[] | null; empty: string; problem: string | null; onRetry: () => void };

test("top traders fills from trades shaped like the live ones, also from swaps read on chain", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const [one, two] = [row(0xa1), row(0xa2)];
  const chainToken = { ...two, quoteUsd: 50, quoteDecimals: 18, tokenDecimals: 18, priceUsd: 1, tokenIsToken0: true };
  const swap = (kind: "buy" | "sell", trader: string, okb: bigint, n: number) => ({ kind, token: two.address, trader, okb, tokens: 10n ** 18n, txHash: "0x" + String(n).repeat(64), blockNumber: 1n, timestamp: Math.floor(Date.now() / 1000) - 60, sqrtPriceX96: 2n ** 96n });
  const answers: Record<string, unknown[]> = {
    [one.address]: parseTradesResponse(
      { data: [listed(one.address, "buy", ALICE, "75.25", "1", 5), listed(one.address, "buy", ALICE, "24.75", "2", 9), listed(one.address, "sell", BOB, "900", "3", 4), listed(one.address, "buy", BOB, "500", "4", 25 * 60)] },
      one.address, "OKB",
    ),
    [two.address]: mergeTrades([], [
      onchainSwapToMarketTrade(chainToken as never, swap("buy", CAROL, 4n * 10n ** 18n, 5) as never),
      onchainSwapToMarketTrade(chainToken as never, swap("buy", CHAINS.mainnet.swapRouter02!, 9n * 10n ** 18n, 6) as never),
    ]),
  };
  globalThis.fetch = (async (url: string) => Response.json({ trades: answers[/0x[0-9a-f]{40}/.exec(url)![0]] })) as typeof fetch;
  const { rows, problem } = people((await open(t, { tokens: [one, two] })).tree);
  assert.deepEqual(rows!.map((r) => [r.address.toLowerCase(), r.detail, r.value]), [[CAROL, "1 buy", "$200.00"], [ALICE, "2 buys", "$100.00"]]);
  assert.equal(problem, null);
});

test("trades that could not be loaded are not shown as nobody trading", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  let up = false;
  const token = row(0xa1);
  globalThis.fetch = (async () => (up ? Response.json({ trades: parseTradesResponse({ data: [listed(token.address, "buy", ALICE, "10", "1", 5)] }, token.address, "OKB") }) : new Response("{}", { status: 502 }))) as typeof fetch;
  const view = await open(t, { tokens: [token] });
  assert.equal(people(view.tree).problem, "The latest trades didn't load.");
  up = true;
  people(view.tree).onRetry();
  await settle();
  await settle();
  assert.deepEqual([people(view.tree).rows!.length, people(view.tree).problem], [1, null]);
});

test("a phone row keeps the full token name and ticker instead of clipping them", () => {
  const source = readFileSync(new URL("../../components/leaderboard/LeaderboardView.tsx", import.meta.url), "utf8");
  const link = /<Link href=\{`\/token\/\$\{token\.address\}`\} className=\{`([^`]+)`\}>\s*\{token\.name\} <span className="font-normal text-mute">\{token\.symbol\}<\/span>/.exec(source);
  assert.ok(link, "the token row still writes the name and ticker together");
  const classes = link[1]!;
  assert.match(classes, /\bbreak-words\b/);
  assert.doesNotMatch(classes, /(?:^|\s)truncate(?:\s|$)/);
  assert.match(classes, /\bmd:truncate\b/);
});

test("tokens whose price moved are asked for trades while the trade counts are missing", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => (asked.push(url), Response.json({ trades: [] }))) as typeof fetch;
  const none = { txns24h: { buys: 0, sells: 0 }, startingMc: 100n };
  await open(t, { tokens: [row(0xa1, { ...none, marketCap: 100n }), row(0xa2, { ...none, marketCap: 300n })] });
  assert.deepEqual(asked.map((url) => /0x0*(\w+)\//.exec(url)![1]), ["a2"]);
});
