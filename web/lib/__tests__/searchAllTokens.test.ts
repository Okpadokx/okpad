/** With more launches than the list holds, search on the home page and the Trade tab still finds every token. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: { "@/lib/snapshotCache": ["getAllPublicTokens"], "@/components/token/TradePanel": ["TradePanel"], "@/components/WalletSession": ["useWalletSession"], "next/navigation": ["useRouter"] } },
});
const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
const load = (path: string) => import(path) as Promise<Record<string, never>>;
const { GET } = (await load("../../app/api/search/route.ts")) as unknown as { GET: (request: unknown) => Promise<Response> };
const { NextRequest } = (await load("next/server.js")) as unknown as { NextRequest: new (url: string) => unknown };
const { useTokenSearch } = (await load("../../components/home/useTokenSearch.ts")) as unknown as typeof import("../../components/home/useTokenSearch.ts");
const { TradeTab, pickerRows } = (await load("../../components/token/TradeTab.tsx")) as unknown as { TradeTab: (p: object) => unknown; pickerRows: (tokens: readonly object[], query: string) => { symbol: string }[] };
const { HomeView } = (await load("../../components/home/HomeView.tsx")) as unknown as { HomeView: (p: object) => unknown };
const { MAX_LISTED, MAX_ROW_RESULTS, pickListed } = await import("../publicList.ts");
const { tokenFromJson } = await import("../snapshotCodec.ts");
const { defaultPublicTradeToken } = await import("../config.ts");
const { DEFAULT_FEED } = await import("../homeFeed.ts");

const address = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
const row = (n: number, over: object = {}) => ({
  address: address(n), pool: address(n + 100_000), name: "Coin " + n, symbol: "C" + n, metadataURI: "", creator: address(9), feeRecipient: address(9), factory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  createdAt: String(n), positionId: "1", lpNftTokenId: "1", startingMcOkb: "0", startingMc: "100", totalSupply: "1", price: "1", marketCap: "100", volumeOkb: "0", liquidity: "0", poolQuoteBalance: "0",
  quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", quoteSymbol: "OKB", quoteDecimals: 18, tokenDecimals: 18, extraTaxBps: 0, tokenIsToken0: true,
  quoteUsd: "50", priceUsd: "1", marketCapUsd: String(1000 + n), volume24hUsd: "0", priceChange24hPct: null, txns24h: { buys: 0, sells: 0 }, ...over,
});
const ALL = Array.from({ length: 812 }, (_, i) => row(i + 1, i === 200 ? { name: "Quiet Heron", symbol: "HERON", marketCapUsd: "1" } : {}));
const HERON = address(201);
const LISTED = pickListed(ALL as never, MAX_LISTED).map(tokenFromJson as never) as { address: string }[];

mocks["@/lib/snapshotCache"] = { getAllPublicTokens: async () => ALL };
mocks["next/navigation"] = { useRouter: () => ({ push() {} }) };
mocks["@/components/WalletSession"] = { useWalletSession: () => ({ account: null, openLogin() {} }) };
mocks["@/components/token/TradePanel"] = { TradePanel: () => null };
let asked: string[] = [];
let down = false;
globalThis.fetch = (async (input: string) => {
  if (!String(input).startsWith("/api/search")) return new Response("{}", { status: 500 });
  asked.push(input);
  return down ? new Response("{}", { status: 502 }) : GET(new NextRequest("https://okpad.family" + input));
}) as typeof fetch;
Object.assign(globalThis, { window: { localStorage: { getItem: () => null, setItem() {} } } });
const typed = () => new Promise((resolve) => setTimeout(resolve, 340));

test("the older token is really outside the list", () => {
  assert.equal(LISTED.length, MAX_LISTED);
  assert.equal(LISTED.some((t) => t.address === HERON), false);
});

test("whole rows come back with a limit and the number of matches", async () => {
  const answer = (await (await GET(new NextRequest("https://okpad.family/api/search?rows=1&q=coin"))).json()) as { tokens: { priceUsd: string }[]; total: number };
  assert.equal(answer.tokens.length, MAX_ROW_RESULTS);
  assert.equal(answer.total, 811);
  assert.equal(answer.tokens[0]!.priceUsd, "1");
  const short = (await (await GET(new NextRequest("https://okpad.family/api/search?rows=1&q=c"))).json()) as { tokens: unknown[] };
  assert.deepEqual(short.tokens, []);
});

test("home: an older token is found, with a searching note first", async (t) => {
  asked = [];
  const props = {
    chainKey: "mainnet", explorer: "", tokens: LISTED, tokenCount: 812, incomplete: false, tape: [], ready: true, online: true, launchFee: 1n,
    query: "heron", setQuery() {}, options: DEFAULT_FEED, setOptions() {}, onLaunch() {}, onRetry() {}, onTrade() {},
  };
  const view = render(HomeView, props);
  t.after(view.unmount);
  const cards = () => elements(view.tree).flatMap((node) => ((node.props.token as { address?: string })?.address ? [(node.props.token as { address: string }).address] : []));
  const search = () => elements(view.tree).find((node) => node.props.search)!.props.search as { note: string | null; loading: boolean };
  assert.deepEqual([search().loading, search().note], [true, "Searching all 812 tokens…"]);
  assert.doesNotMatch(text(view.tree), /No tokens match/);
  await typed();
  assert.deepEqual(cards(), [HERON]);
  assert.equal(search().note, null);
  assert.equal(asked.length, 1);
});

test("Trade tab: an older token is found, and picking it hands its row over", async (t) => {
  const picks: unknown[][] = [];
  const view = render(TradeTab, {
    token: LISTED[0], tokens: LISTED, tokenCount: 812, chainKey: "mainnet", ready: true, online: true, onSelect: (...args: unknown[]) => picks.push(args), onDone() {}, onLaunch() {}, onRetry() {},
  });
  t.after(view.unmount);
  const picker = () => elements(view.tree).find((node) => node.props.onPick)!.props as { rows: { address: string }[]; setQuery: (q: string) => void; onPick: (a: string) => void };
  picker().setQuery("HERON");
  await typed();
  assert.deepEqual(picker().rows.map((r) => r.address), [HERON]);
  picker().onPick(HERON);
  assert.equal(picks[0]![0], HERON);
  assert.equal((picks[0]![1] as { address: string }).address, HERON);
});

test("the trade form stays on a chosen token that the list leaves out", () => {
  const heron = tokenFromJson(ALL[200] as never);
  const listed = LISTED as unknown as (typeof heron)[];
  assert.equal(defaultPublicTradeToken(listed, HERON, heron), heron);
  assert.equal(defaultPublicTradeToken(listed, HERON, listed[5]), listed[0], "the row of another token is never used");
  assert.equal(defaultPublicTradeToken(listed, HERON), listed[0]);
});

test("a failed search says so, keeps what the page has, and can be tried again", async (t) => {
  down = true;
  t.after(() => void (down = false));
  const view = render(({ q }: { q: string }) => useTokenSearch(q, 812), { q: "heron" });
  t.after(view.unmount);
  await typed();
  assert.equal(view.tree.failed, true);
  assert.match(view.tree.note!, /older ones can be missing/);
  down = false;
  view.tree.retry();
  await typed();
  assert.deepEqual([view.tree.failed, view.tree.rows.map((r) => r.address)], [false, [HERON]]);
});

test("typing asks once, a late answer to an earlier text is dropped, and a complete list asks nothing", async (t) => {
  asked = [];
  const view = render(({ q, n }: { q: string; n: number | null }) => useTokenSearch(q, n), { q: "co", n: 812 as number | null });
  t.after(view.unmount);
  view.update({ q: "coin", n: 812 });
  view.update({ q: "heron", n: 812 });
  await typed();
  assert.equal(asked.length, 1);
  assert.deepEqual(view.tree.rows.map((r) => r.address), [HERON]);
  view.update({ q: "coin", n: 812 });
  await typed();
  assert.match(view.tree.note!, /811 tokens match\. The best 40 are here/);
  view.update({ q: "h", n: 812 });
  assert.match(view.tree.note!, /one more character/);
  asked = [];
  view.update({ q: "heron", n: null });
  await typed();
  assert.deepEqual([asked.length, view.tree.note, view.tree.rows.length], [0, null, 0]);
});

test("an exact ticker is not cut off by larger tokens that hold the same text", () => {
  const many = [...Array.from({ length: 60 }, (_, i) => row(i + 1, { name: "Cat number " + i, symbol: "XCAT" + i })), row(99, { name: "Cat", symbol: "CAT", marketCapUsd: "1" })].map(tokenFromJson as never);
  assert.equal(pickerRows(many as never, "cat")[0]!.symbol, "CAT");
});
