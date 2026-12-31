/** Home and explore: the line under the list follows the tokens on screen after a search or filter. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });
const { HomeView } = (await import("../../components/home/HomeView.tsx")) as unknown as { HomeView: (p: object) => unknown };
const { DEFAULT_FEED } = await import("../homeFeed.ts");

const address = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
const row = (n: number, over: object = {}) => ({
  address: address(n), pool: address(n + 100), name: "Coin " + n, symbol: "C" + n, metadataURI: "", creator: address(9), feeRecipient: address(9), factory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  createdAt: String(n), positionId: "1", lpNftTokenId: "1", startingMcOkb: "0", startingMc: "100", totalSupply: "1", price: "1", marketCap: "100", volumeOkb: "0", liquidity: "0", poolQuoteBalance: "0",
  quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", quoteSymbol: "OKB", quoteDecimals: 18, tokenDecimals: 18, extraTaxBps: 0, tokenIsToken0: true,
  quoteUsd: "50", priceUsd: "1", marketCapUsd: String(1000 + n), volume24hUsd: 0, priceChange24hPct: null, txns24h: { buys: 0, sells: 0 }, ...over,
});

const NIGHT = row(1, { name: "Night Market", symbol: "NIGHT", marketCapUsd: "9180", volume24hUsd: 0 });
const CAT = row(2, { name: "Ok cat", symbol: "Okcat", marketCapUsd: "2940", volume24hUsd: 35.59, txns24h: { buys: 3, sells: 2 } });
const TOKENS = [NIGHT, CAT];

Object.assign(globalThis, { window: { localStorage: { getItem: () => null, setItem() {} } } });
globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

const props = (over: object = {}) => ({
  chainKey: "mainnet", explorer: "", tokens: TOKENS, tokenCount: null, incomplete: false, tape: [], ready: true, online: true, launchFee: 1n,
  query: "", setQuery() {}, options: DEFAULT_FEED, setOptions() {}, onLaunch() {}, onRetry() {}, onTrade() {},
  ...over,
});

const strip = (tree: unknown) => {
  const node = elements(tree).find((el) => el.props["data-testid"] === "explore-stats-strip");
  assert.ok(node, "the line under the list is missing");
  return text(node);
};
const shown = (tree: unknown) =>
  elements(tree).flatMap((node) => ((node.props.token as { name?: string })?.name ? [(node.props.token as { name: string }).name] : []));

test("searching Night counts only Night Market and drops the full-list volume", (t) => {
  const view = render(HomeView, props({ query: "Night" }));
  t.after(view.unmount);
  assert.deepEqual(shown(view.tree), ["Night Market"]);
  assert.match(strip(view.tree), /^1 token\./);
  assert.doesNotMatch(strip(view.tree), /2 tokens/);
  assert.doesNotMatch(strip(view.tree), /\$35\.59/);
});

test("with no search the line still counts every listed token and the full 24h volume", (t) => {
  const view = render(HomeView, props());
  t.after(view.unmount);
  assert.deepEqual(shown(view.tree).sort(), ["Night Market", "Ok cat"]);
  assert.match(strip(view.tree), /^2 tokens, \$35\.59 traded in the last 24 hours\./);
});

test("a truncated list still says how many tokens are listed until a search narrows it", (t) => {
  const all = render(HomeView, props({ tokenCount: 812 }));
  t.after(all.unmount);
  assert.match(strip(all.tree), /^2 of 812 tokens are listed here, with \$35\.59 traded in the last 24 hours\./);
  const night = render(HomeView, props({ tokenCount: 812, query: "Night" }));
  t.after(night.unmount);
  assert.match(strip(night.tree), /^1 token\./);
  assert.doesNotMatch(strip(night.tree), /812/);
});

test("a pair filter counts only the tokens that stay on screen", (t) => {
  const usdc = row(3, { name: "USD Cat", symbol: "UCAT", quote: "0xB6CEceAB302E2E4948951eE7843FC24E92933061", quoteSymbol: "USDC", quoteDecimals: 6, volume24hUsd: 10 });
  const view = render(HomeView, props({ tokens: [...TOKENS, usdc], options: { ...DEFAULT_FEED, pair: "group:stables" } }));
  t.after(view.unmount);
  assert.deepEqual(shown(view.tree), ["USD Cat"]);
  assert.match(strip(view.tree), /^1 token, \$10\.00 traded in the last 24 hours\./);
});

test("a pair filter matching all loaded rows does not show the global token total", (t) => {
  const view = render(HomeView, props({
    tokenCount: 812,
    options: { ...DEFAULT_FEED, pair: "group:blue" },
  }));
  t.after(view.unmount);
  assert.deepEqual(shown(view.tree).sort(), ["Night Market", "Ok cat"]);
  assert.match(strip(view.tree), /^2 tokens, \$35\.59 traded in the last 24 hours\./);
  assert.doesNotMatch(strip(view.tree), /812/);
});
