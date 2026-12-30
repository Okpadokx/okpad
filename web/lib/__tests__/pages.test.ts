import test from "node:test";
import assert from "node:assert/strict";
import { axisTicks, fillQuietDays, formatAxisUsd, hasActivity, sumUsd } from "../../components/analytics/formatters.ts";
import type { DailyMetricPoint, MetricsTotals } from "../../components/analytics/types.ts";
import { busiestTokens, creatorEarned, rankCreators, rankTokens, rankTraders, type BoardToken, type BoardTrade } from "../leaderboard.ts";

const point = (date: string, volumeUsd: number): DailyMetricPoint => ({
  date, volumeUsd, feesUsd: 1, treasuryUsd: 1, buybackUsd: 1, creatorUsd: 1, holderUsd: 0, launches: 1, launchFeesUsd: 1,
});

test("quiet days between trades and up to today are added as zeros", () => {
  const days = fillQuietDays([point("2026-12-30", 5), point("2027-01-02", 7)], "2027-01-03T10:00:00.000Z");
  assert.deepEqual(days.map((d) => [d.date, d.volumeUsd]), [["2026-12-30", 5], ["2026-12-31", 0], ["2027-01-01", 0], ["2027-01-02", 7], ["2027-01-03", 0]]);
  assert.deepEqual(fillQuietDays([], "2027-01-03T10:00:00.000Z"), []);
  assert.equal(fillQuietDays([point("bad", 1)], "x").length, 1);
});

test("axis ticks are round numbers that reach the highest bar", () => {
  assert.deepEqual(axisTicks(98_000), [0, 50_000, 100_000]);
  assert.deepEqual(axisTicks(3, true), [0, 1, 2, 3]);
  assert.deepEqual(axisTicks(1, true), [0, 1]);
  assert.deepEqual(axisTicks(0), [0]);
  for (const max of [0.0123, 0.7, 19, 1234, 7.7e6]) {
    const ticks = axisTicks(max);
    assert.ok(ticks[ticks.length - 1]! >= max && ticks.length <= 5, String(max));
  }
  assert.deepEqual([0, 500, 20_000, 2_500_000].map(formatAxisUsd), ["$0", "$500", "$20K", "$2.5M"]);
});

test("missing prices are never shown as zero", () => {
  assert.equal(sumUsd(null, undefined), null);
  assert.equal(sumUsd(null, 4), 4);
});

test("activity is any launch, trade, volume or fee", () => {
  const totals = { launches: 0, trades: 0, volumeUsd: 0, feesUsd: null } as MetricsTotals;
  assert.equal(hasActivity({ totals, daily: [] }), false);
  assert.equal(hasActivity({ totals: { ...totals, launches: 1 }, daily: [] }), true);
});

const token = (n: number, over: Partial<BoardToken> = {}): BoardToken => ({
  address: "0xA" + n, creator: "0xC1", createdAt: BigInt(n), marketCapUsd: n, volume24hUsd: 0, priceChange24hPct: null, txns24h: { buys: 0, sells: 0 }, ...over,
});

test("tokens without a day-old price rank last by price change", () => {
  const rows = rankTokens([token(1), token(2, { priceChange24hPct: -40 }), token(3, { priceChange24hPct: 0 })], "change");
  assert.deepEqual(rows.map((r) => r.address), ["0xA3", "0xA2", "0xA1"]);
});

test("creators earn 70% of the 1% pool fee, and nothing from tokens that pay holders", () => {
  const list = [token(1, { volume24hUsd: 10_000 }), token(2, { volume24hUsd: 5_000 }), token(3, { creator: "0xC2", volume24hUsd: 1_000 })];
  assert.equal(creatorEarned(list[0]!), 70);
  const rows = rankCreators(list, new Set(["0xa1"]));
  assert.deepEqual(rows.map((r) => [r.address, r.tokens, r.earnedUsd]), [["0xC1", 2, 35], ["0xC2", 1, 7]]);
});

test("traders rank by dollars bought today, without routers, sells or old trades", () => {
  const now = 1_000_000;
  const trade = (trader: string, volumeUsd: number, over: Partial<BoardTrade> = {}): BoardTrade => ({ txHash: "0x1", kind: "buy", trader, volumeUsd, timestamp: now - 60, ...over });
  const rows = rankTraders(
    [trade("0xAA", 5), trade("0xaa", 6), trade("0xBB", 10), trade("0xRouter", 99), trade("0xBB", 50, { kind: "sell" }), trade("0xBB", 50, { timestamp: now - 90_000 }), trade("0x" + "0".repeat(40), 70)],
    new Set(["0xrouter"]),
    now,
  );
  assert.deepEqual(rows.map((r) => [r.address, r.boughtUsd, r.buys]), [["0xAA", 11, 2], ["0xBB", 10, 1]]);
});

test("only traded tokens are asked for their trades", () => {
  const rows = busiestTokens([token(1), token(2, { txns24h: { buys: 1, sells: 0 } }), token(3, { txns24h: { buys: 2, sells: 2 } })], 1);
  assert.deepEqual(rows.map((r) => r.address), ["0xA3"]);
});
