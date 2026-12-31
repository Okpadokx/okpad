import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DEFAULT_FEED, feedTotalText, matchesPair, matchesSearch, pairOptions, selectFeed, trendingTokens, type FeedToken } from "../homeFeed.ts";
import { identicon } from "../identicon.ts";
import { computeTopHolders, coversBlocks } from "../marketDataParsers.ts";
import { FIXED_QUOTE_ASSETS, QUOTE_ASSETS } from "../quotes.ts";
import { sparkFromCandles, sparkPath } from "../sparkline.ts";
import { creatorFeeOnVolume, flowTradeFromSwap, summarizeFlow, type FlowTrade } from "../tradeFlow.ts";

const quote = (symbol: string) => QUOTE_ASSETS.find((q) => q.symbol === symbol)!.address;
const token = (n: number, over: Partial<FeedToken> = {}): FeedToken => ({
  address: "0x" + n.toString(16).padStart(40, "0"),
  name: "Token " + n,
  symbol: "T" + n,
  quote: quote("OKB"),
  extraTaxBps: 0,
  createdAt: BigInt(n),
  marketCap: 0n,
  marketCapUsd: 0,
  volume24hUsd: 0,
  txns24h: { buys: 0, sells: 0 },
  ...over,
});
const none: { watchlist: string[]; dividends: Set<string> } = { watchlist: [], dividends: new Set<string>() };
const names = (rows: FeedToken[]) => rows.map((t) => t.symbol).join(" ");

test("feed sorts by market cap, volume and launch time, newest first on ties", () => {
  const rows = [
    token(1, { marketCapUsd: 50, volume24hUsd: 9 }),
    token(2, { marketCapUsd: 90, volume24hUsd: 1 }),
    token(3),
    token(4),
  ];
  assert.equal(names(selectFeed(rows, DEFAULT_FEED, "", none)), "T2 T1 T4 T3");
  assert.equal(names(selectFeed(rows, { ...DEFAULT_FEED, sort: "volume" }, "", none)), "T1 T2 T4 T3");
  assert.equal(names(selectFeed(rows, { ...DEFAULT_FEED, sort: "new" }, "", none)), "T4 T3 T2 T1");
  const active = [
    token(1, { marketCapUsd: 100, txns24h: { buys: 0, sells: 0 } }),
    token(2, { marketCapUsd: 20, txns24h: { buys: 3, sells: 2 }, volume24hUsd: 5 }),
    token(3, { marketCapUsd: 50, txns24h: { buys: 1, sells: 0 }, volume24hUsd: 2 }),
  ];
  assert.equal(names(selectFeed(active, { ...DEFAULT_FEED, sort: "hot" }, "", none)), "T2 T3 T1");
  assert.equal(names(rows), "T1 T2 T3 T4", "the input list is not reordered");
});

test("feed filters by pair, tax, watchlist, holder payouts and search together", () => {
  const rows = [
    token(1, { quote: quote("USDC") }),
    token(2, { quote: quote("wNVDAx"), extraTaxBps: 200 }),
    token(3, { quote: quote("xBTC") }),
    token(4),
  ];
  const pick = (over: Partial<typeof DEFAULT_FEED>, query = "", sets = none) =>
    names(selectFeed(rows, { ...DEFAULT_FEED, sort: "new", ...over }, query, sets));
  assert.equal(pick({ pair: "group:stables" }), "T1");
  assert.equal(pick({ pair: "group:equities" }), "T2");
  assert.equal(pick({ pair: "group:blue" }), "T4 T3");
  assert.equal(pick({ pair: "quote:" + quote("OKB").toUpperCase().replace("0X", "0x") }), "T4");
  assert.equal(pick({ show: "tax" }), "T2");
  assert.equal(pick({ show: "watch" }, "", { ...none, watchlist: [rows[2]!.address] }), "T3");
  assert.equal(pick({ show: "dividends" }, "", { ...none, dividends: new Set([rows[0]!.address]) }), "T1");
  assert.equal(pick({}, " token 4 "), "T4");
  assert.equal(pick({ show: "tax" }, "T1"), "");
});

test("every supported pair belongs to a filter family, and only used pairs are listed one by one", () => {
  const { groups, pairs } = pairOptions([token(1, { quote: quote("USDC") })]);
  for (const asset of FIXED_QUOTE_ASSETS) {
    assert.equal(groups.filter((g) => matchesPair(asset.address, g.value)).length, 1, asset.symbol);
  }
  assert.deepEqual(pairs.map((p) => p.label), ["USDC"]);
});

test("trending is empty without trades or with very few tokens, and ranks by activity", () => {
  assert.deepEqual(trendingTokens([1, 2, 3, 4].map((n) => token(n))), []);
  assert.deepEqual(trendingTokens([token(1, { volume24hUsd: 500 })]), []);
  const rows = [token(1), token(2, { txns24h: { buys: 1, sells: 0 } }), token(3, { txns24h: { buys: 5, sells: 4 } }), token(4)];
  assert.equal(names(trendingTokens(rows)), "T3 T2");
});

test("sparklines come only from enough real candles in the last 24 hours", () => {
  const now = 1_800_000_000;
  const at = (hoursAgo: number, close: number) => ({ timestamp: now - hoursAgo * 3600, open: close, close });
  assert.equal(sparkFromCandles([], now), null);
  assert.equal(sparkFromCandles([at(1, 1), at(2, 1), at(3, 1)], now), null);
  assert.equal(sparkFromCandles([at(30, 1), at(29, 2), at(28, 3), at(27, 4), at(1, 5)], now), null);
  const spark = sparkFromCandles([at(0, 4), at(8, 1), at(6, 2), at(4, 3)], now)!;
  assert.equal(spark.length, 32);
  assert.equal(spark[0], 1);
  assert.equal(spark[31], 4);
  // Between trades the price stays where the last trade left it.
  assert.deepEqual([...new Set(spark)], [1, 2, 3, 4]);
});

test("sparkPath stays inside its box and copes with a flat price", () => {
  const ys = [...sparkPath([1, 5, 3], 100, 20).matchAll(/ (-?[\d.]+)/g)].map((m) => Number(m[1]));
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [2, 18]);
  assert.equal(sparkPath([2, 2], 10, 20), "M0.0 10.0L10.0 10.0");
  assert.equal(sparkPath([1], 10, 20), "");
});

const trade = (kind: "buy" | "sell", volumeUsd: number, quoteAmount = 1): FlowTrade => ({
  txHash: "0x1", kind, trader: "0x2", tokenAmount: 1, quoteAmount, quoteSymbol: "OKB", volumeUsd, timestamp: 1,
});

test("bought and sold totals use dollars only when every trade has a price", () => {
  assert.equal(summarizeFlow([]), null);
  assert.deepEqual(summarizeFlow([trade("buy", 30), trade("buy", 45), trade("sell", 25)]), {
    buys: 2, sells: 1, bought: 75, sold: 25, unit: "usd", boughtPct: 75,
  });
  const mixed = summarizeFlow([trade("buy", 30, 1), trade("sell", 0, 3)])!;
  assert.deepEqual([mixed.unit, mixed.bought, mixed.sold, mixed.boughtPct], ["quote", 1, 3, 25]);
});

test("on-chain swaps are shown in the pair's own units", () => {
  const swap = { txHash: "0x1", kind: "buy" as const, trader: "0x2", okb: 125_500_000n, tokens: 5n * 10n ** 18n };
  const usdc = flowTradeFromSwap(swap, { quoteDecimals: 6, quoteSymbol: "USDC", quoteUsd: 1, tokenDecimals: 18 });
  assert.deepEqual([usdc.quoteAmount, usdc.quoteSymbol, usdc.volumeUsd, usdc.tokenAmount], [125.5, "USDC", 125.5, 5]);
  assert.equal(flowTradeFromSwap(swap, { quoteDecimals: 6, quoteSymbol: "USDC", quoteUsd: 0, tokenDecimals: 18 }).volumeUsd, 0);
});

test("creator earnings are 70% of the 1% pool fee", () => {
  assert.equal(creatorFeeOnVolume(1_000, 10_000, 7_000), 7);
  assert.equal(creatorFeeOnVolume(0, 10_000, 7_000), 0);
});

test("holder count leaves out the pool, the locker and burned tokens", () => {
  const at = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
  const rows = [at(1), at(2), at(3), "0x000000000000000000000000000000000000dEaD" as const].map((address) => ({ address, balance: 10n }));
  assert.equal(computeTopHolders(rows, 40n, { pool: at(1), creator: at(2), lpLocker: at(9) }).holderCount, 2);
});

test("the holder count is only called complete when no block was skipped", () => {
  assert.equal(coversBlocks([{ from: 50n, to: 99n }, { from: 0n, to: 49n }], 5n, 99n), true);
  assert.equal(coversBlocks([{ from: 0n, to: 49n }, { from: 51n, to: 99n }], 5n, 99n), false);
  assert.equal(coversBlocks([{ from: 0n, to: 90n }], 5n, 99n), false);
});

test("identicons are stable, mirrored and never near-empty", () => {
  for (let n = 1; n < 300; n += 1) {
    const { cells } = identicon(token(n).address);
    assert.ok(cells.length >= 5);
    for (const c of cells) assert.ok(cells.some((o) => o.x === 4 - c.x && o.y === c.y));
  }
  assert.deepEqual(identicon("0xABC"), identicon("0xabc"));
});

test("home and token pages keep their trust notes and avoid claims OKPad cannot back", () => {
  const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  const view = read("components/TokenView.tsx") + read("messages/en.ts");
  for (const note of ["LP Locked Forever", "No Mint", "No Pause", "Launched on OKPad", "Not a review of this token.", "TokenCopycatWarning", "CreatorHoldings"]) {
    assert.ok(view.includes(note), note);
  }
  const files = ["home", "token"].flatMap((dir) =>
    readdirSync(new URL("../../components/" + dir, import.meta.url)).map((f) => read(`components/${dir}/${f}`)),
  );
  for (const source of files) {
    assert.doesNotMatch(source.replace(/safe-area-inset|motion-safe/g, ""), /\b(safe|audited|verified)\b/i);
    assert.doesNotMatch(source, /gradient|rounded-full/);
  }
});

test("a ticker is found the way it is shown, with a dollar sign", () => {
  const cat = { name: "Ok cat", symbol: "Okcat", address: "0xD435e90B35F2fBc04bf3b075830Ed6A2530C4a03" };
  for (const query of ["$okcat", " $Okcat ", "okcat", "ok c", "0xd435", ""]) assert.equal(matchesSearch(cat, query), true, query);
  for (const query of ["$cat", "dog"]) assert.equal(matchesSearch(cat, query), false, query);
  assert.equal(matchesSearch({ ...cat, symbol: "$Okcat" }, "$okcat"), true);
});

test("the count under the feed says when the list holds only some of the tokens", () => {
  assert.equal(feedTotalText(1, null, 0), "1 token.");
  assert.equal(feedTotalText(12, null, 2_500), "12 tokens, $2.50K traded in the last 24 hours.");
  assert.equal(feedTotalText(500, 812, 2_500), "500 of 812 tokens are listed here, with $2.50K traded in the last 24 hours.");
});
