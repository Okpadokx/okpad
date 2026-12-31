import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseMetricsResponse } from "../../components/analytics/types.ts";
import {
  computeDailyRevenue,
  computeProtocolRevenue,
  filterDailyByRange,
  formatBpsPercent,
  formatCount,
  formatPercent,
  formatShortDate,
  formatTimestamp,
  formatTokenAmount,
  formatUsdDelta,
  formatUsdMetric,
  treasuryReceivedUsd,
  getDailyMetricValue,
  shortenHash,
  sortAssetsByFees,
} from "../../components/analytics/formatters.ts";

test("treasury received total is the pool share plus launch fees", () => {
  assert.equal(treasuryReceivedUsd(1.13489, 3.670252), 1.13489 + 3.670252);
  assert.equal(formatUsdMetric(treasuryReceivedUsd(1.13489, 3.670252)), "$4.81");
  assert.equal(treasuryReceivedUsd(1.13, null), 1.13);
  assert.equal(treasuryReceivedUsd(null, 3.67), 3.67);
  assert.equal(treasuryReceivedUsd(null, null), null);
});

test("parseMetricsResponse parses a complete metrics payload and sorts daily ascending", () => {
  const parsed = parseMetricsResponse({
    updatedAt: "2026-12-29T18:00:00.000Z",
    totals: {
      volumeUsd: 1250000,
      feesUsd: 12500,
      treasuryUsd: 1250,
      buybackUsd: 2500,
      creatorUsd: 6250,
      holderUsd: 2500,
      launchFeesUsd: 420,
      launches: 42,
      trades: 3180,
    },
    last24h: {
      volumeUsd: 98000,
      feesUsd: 980,
      treasuryUsd: 98,
      buybackUsd: 196,
      creatorUsd: 490,
      holderUsd: 196,
      launchFeesUsd: 30,
      launches: 3,
      trades: 210,
    },
    daily: [
      { date: "2026-12-29", volumeUsd: 98000, feesUsd: 980, treasuryUsd: 98, buybackUsd: 196, creatorUsd: 490, holderUsd: 196, launches: 3 },
      { date: "2026-12-28", volumeUsd: 80000, feesUsd: 800, treasuryUsd: 80, buybackUsd: 160, creatorUsd: 400, holderUsd: 160, launches: 2 },
    ],
    byAsset: [
      { symbol: "OKB", address: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", fees: "180.5", treasury: "18.05", buybackReserve: "36.1", feesUsd: 9025 },
    ],
    buyback: {
      active: false,
      mainToken: null,
      reserveUsd: 2500,
      spentUsd: 0,
      tokensBought: "0",
      tokensBurned: "0",
      percentSupplyBurned: null,
      recent: [],
    },
    split: { feeBps: 100, creatorBps: 7000, treasuryBps: 1000, buybackBps: 2000 },
  });

  assert.equal(parsed.daily.length, 2);
  assert.equal(parsed.daily[0].date, "2026-12-28");
  assert.equal(parsed.daily[1].date, "2026-12-29");
  assert.equal(parsed.buyback.active, false);
  assert.equal(parsed.buyback.mainToken, null);
  assert.equal(parsed.totals.launches, 42);
  assert.equal(parsed.split.buybackBps, 2000);
});

test("parseMetricsResponse handles null USD fields and empty arrays gracefully", () => {
  const parsed = parseMetricsResponse({
    updatedAt: "2026-12-29T18:00:00.000Z",
    totals: { volumeUsd: null, feesUsd: null, treasuryUsd: null, buybackUsd: null, creatorUsd: null, holderUsd: null, launchFeesUsd: null, launches: 0, trades: 0 },
    last24h: { volumeUsd: null, feesUsd: null, treasuryUsd: null, buybackUsd: null, creatorUsd: null, holderUsd: null, launchFeesUsd: null, launches: 0, trades: 0 },
    daily: [],
    byAsset: [],
    buyback: { active: false, mainToken: null, reserveUsd: null, spentUsd: null, tokensBought: "0", tokensBurned: "0", percentSupplyBurned: null, recent: [] },
    split: { feeBps: 100, creatorBps: 7000, treasuryBps: 1000, buybackBps: 2000 },
  });

  assert.equal(computeProtocolRevenue(parsed.totals), null);
  assert.equal(formatUsdMetric(parsed.totals.volumeUsd), "—");
  assert.equal(formatUsdDelta(parsed.last24h.feesUsd), "24h unavailable");
  assert.equal(formatPercent(parsed.buyback.percentSupplyBurned), "—");
  assert.throws(() => parseMetricsResponse(null), /Invalid metrics payload/);
});

test("computeProtocolRevenue and computeDailyRevenue sum non-null USD components", () => {
  assert.equal(computeProtocolRevenue({ treasuryUsd: 1250, buybackUsd: 2500, launchFeesUsd: 420 }), 4170);
  assert.equal(computeProtocolRevenue({ treasuryUsd: 100, buybackUsd: null, launchFeesUsd: 25 }), 125);
  assert.equal(computeProtocolRevenue({ treasuryUsd: null, buybackUsd: null, launchFeesUsd: null }), null);
  assert.equal(computeDailyRevenue({ treasuryUsd: 80, buybackUsd: 160 }), 240);
  assert.equal(computeDailyRevenue({ treasuryUsd: null, buybackUsd: null }), null);
});

test("filterDailyByRange slices trailing days for 7d, 30d, 90d and keeps all for all", () => {
  const days = Array.from({ length: 45 }, (_, i) => ({
    date: "2026-11-" + String(i + 1).padStart(2, "0"),
    volumeUsd: i * 1000,
    feesUsd: i * 10,
    treasuryUsd: i,
    buybackUsd: i * 2,
    creatorUsd: i * 5,
    holderUsd: i * 2,
    launches: i,
  }));

  assert.equal(filterDailyByRange(days, "7d").length, 7);
  assert.equal(filterDailyByRange(days, "30d").length, 30);
  assert.equal(filterDailyByRange(days, "90d").length, 45);
  assert.equal(filterDailyByRange(days, "all").length, 45);
  assert.equal(filterDailyByRange(days, "7d")[6].launches, 44);
  assert.equal(getDailyMetricValue(days[10], "revenue"), 30);
  assert.equal(getDailyMetricValue(days[10], "volume"), 10000);
  assert.equal(getDailyMetricValue(days[10], "fees"), 100);
  assert.equal(getDailyMetricValue(days[10], "launches"), 10);
});

test("formatters render USD, token amounts, bps, dates, timestamps, and hashes cleanly", () => {
  assert.equal(formatUsdMetric(0), "$0.00");
  assert.equal(formatUsdMetric(1234.5), "$1,234.50");
  assert.equal(formatUsdMetric(2500000, true), "$2.50M");
  assert.equal(formatUsdMetric(45200, true), "$45.20K");
  assert.equal(formatUsdDelta(1250), "+$1,250.00 in 24h");
  assert.equal(formatUsdDelta(0), "$0.00 in 24h");
  assert.equal(formatCount(3180), "3,180");
  assert.equal(formatTokenAmount("0"), "0");
  assert.equal(formatTokenAmount("1450000"), "1.45M");
  assert.equal(formatTokenAmount("0.00001"), "<0.0001");
  assert.equal(formatTokenAmount("180.5"), "180.5");
  assert.equal(formatPercent(3.456, 2), "3.46%");
  assert.equal(formatBpsPercent(100), "1%");
  assert.equal(formatBpsPercent(7000), "70%");
  assert.equal(formatShortDate("2026-12-29"), "Dec 29");
  assert.equal(shortenHash("0x1234567890abcdef1234567890abcdef12345678"), "0x1234…5678");
  assert.notEqual(formatTimestamp("2026-12-29T18:00:00.000Z"), "—");
  assert.notEqual(formatTimestamp(1767031200), "—");
});

test("the daily analytics table does not force a 420px minimum width", () => {
  const src = readFileSync(new URL("../../components/analytics/DailyChart.tsx", import.meta.url), "utf8");
  const table = src.slice(src.indexOf("Show as a table"));
  assert.match(table, /<table className="w-full[^"]*"/);
  assert.equal(table.includes("min-w-[420px]"), false);
  assert.equal(/min-w-\[\d+px\]/.test(table), false);
});

test("sortAssetsByFees orders by USD fees descending with null USD last", () => {
  const sorted = sortAssetsByFees([
    { symbol: "USDT", address: "0x1", fees: "500", treasury: "50", buybackReserve: "100", feesUsd: 500 },
    { symbol: "NEW", address: "0x2", fees: "900", treasury: "90", buybackReserve: "180", feesUsd: null },
    { symbol: "OKB", address: "0x3", fees: "180", treasury: "18", buybackReserve: "36", feesUsd: 9000 },
  ]);
  assert.deepEqual(sorted.map((a) => a.symbol), ["OKB", "USDT", "NEW"]);
});
