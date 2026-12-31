import assert from "node:assert/strict";
import test from "node:test";
import {
  candlesFromTrades,
  computeTopHolders,
  DEAD_ADDRESS,
  labelHolder,
  mergeTrades,
  parseMultiPoolsResponse,
  parseOhlcvResponse,
  parseTimeframe,
  parseTradesResponse,
  resolveOhlcv,
  timeframeGtPath,
  timeframeSeconds,
  TIMEFRAMES,
  DEFAULT_TIMEFRAME,
  usdVolumeToOkbWei,
  type MarketTrade,
} from "../marketDataParsers.ts";

const TOKEN = "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F" as const;
const POOL = "0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596" as const;
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
const CREATOR = "0xf9cA8656F11E9f867363fd42A737C6837244bA1A" as const;
const LOCKER = "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060" as const;
const TRADER = "0x1111111111111111111111111111111111111111" as const;

test("parseMultiPoolsResponse parses real GeckoTerminal pool stats and ignores malformed entries", () => {
  const parsed = parseMultiPoolsResponse({
    data: [
      {
        attributes: {
          address: POOL.toLowerCase(),
          base_token_price_usd: "0.000002658",
          volume_usd: { h24: "8.3595845303" },
          price_change_percentage: { h24: "-2.117" },
          transactions: { h24: { buys: 1, sells: 2 } },
        },
      },
      { attributes: { address: "" } },
      null,
    ],
  });
  const row = parsed[POOL.toLowerCase()];
  assert.ok(row);
  assert.equal(row.volume24hUsd, 8.3595845303);
  assert.equal(row.priceChange24hPct, -2.117);
  assert.deepEqual(row.txns24h, { buys: 1, sells: 2 });
  assert.equal(row.source, "geckoterminal");
  assert.deepEqual(parseMultiPoolsResponse(null), {});
  assert.deepEqual(parseMultiPoolsResponse({ data: "bad" }), {});
});

test("parseOhlcvResponse sorts candles ascending and filters invalid rows", () => {
  const candles = parseOhlcvResponse({
    data: {
      attributes: {
        ohlcv_list: [
          [1798419600, 0.000003, 0.0000032, 0.0000028, 0.0000031, 4.5],
          [1798416000, 0.0000027, 0.0000027, 0.0000026, 0.00000265, 8.35],
          [0, 1, 1, 1, 1, 1],
          [1798420000, -1, 1, 1, 1, 1],
        ],
      },
    },
  });
  assert.equal(candles.length, 2);
  assert.equal(candles[0].timestamp, 1798416000);
  assert.equal(candles[1].timestamp, 1798419600);
  assert.equal(candles[0].volumeUsd, 8.35);
  assert.deepEqual(parseOhlcvResponse({}), []);
});

test("parseTradesResponse detects buy/sell orientation and sorts newest-first", () => {
  const trades = parseTradesResponse(
    {
      data: [
        {
          attributes: {
            block_number: 79647028,
            block_timestamp: "2026-12-28T00:01:04Z",
            tx_hash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            tx_from_address: CREATOR,
            kind: "buy",
            from_token_address: WOKB,
            to_token_address: TOKEN,
            from_token_amount: "0.05",
            to_token_amount: "1546966.2",
            price_from_in_usd: "84.02",
            price_to_in_usd: "0.00000266",
            volume_in_usd: "4.20",
          },
        },
        {
          attributes: {
            block_number: 79647049,
            block_timestamp: "2026-12-28T00:01:25Z",
            tx_hash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            tx_from_address: CREATOR,
            kind: "sell",
            from_token_address: TOKEN,
            to_token_address: WOKB,
            from_token_amount: "15469.66",
            to_token_amount: "0.000489",
            price_from_in_usd: "0.00000265",
            price_to_in_usd: "84.04",
            volume_in_usd: "0.0411",
          },
        },
      ],
    },
    TOKEN,
    "OKB",
  );
  assert.equal(trades.length, 2);
  assert.equal(trades[0].kind, "sell");
  assert.equal(trades[0].tokenAmount, 15469.66);
  assert.equal(trades[1].kind, "buy");
  assert.equal(trades[1].tokenAmount, 1546966.2);
  assert.equal(trades[1].priceUsd, 0.00000266);
});

test("mergeTrades deduplicates by txHash and candlesFromTrades builds fallback OHLCV", () => {
  const t1: MarketTrade = {
    txHash: "0x1111111111111111111111111111111111111111111111111111111111111111",
    kind: "buy",
    trader: CREATOR,
    tokenAmount: 1000,
    quoteAmount: 0.05,
    quoteSymbol: "OKB",
    volumeUsd: 4.2,
    priceUsd: 0.0000027,
    blockNumber: 100,
    timestamp: 1798416010,
    source: "geckoterminal",
  };
  const t2: MarketTrade = {
    txHash: "0x2222222222222222222222222222222222222222222222222222222222222222",
    kind: "sell",
    trader: TRADER,
    tokenAmount: 500,
    quoteAmount: 0.025,
    quoteSymbol: "OKB",
    volumeUsd: 2.1,
    priceUsd: 0.0000025,
    blockNumber: 105,
    timestamp: 1798416120,
    source: "onchain",
  };
  const merged = mergeTrades([t1], [{ ...t1, source: "onchain" }, t2]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].txHash, t2.txHash);
  assert.equal(merged[1].source, "geckoterminal");

  const candles = candlesFromTrades(merged, "1h");
  assert.equal(candles.length, 1);
  assert.equal(candles[0].open, 0.0000027);
  assert.equal(candles[0].close, 0.0000025);
  assert.equal(candles[0].high, 0.0000027);
  assert.equal(candles[0].low, 0.0000025);
  assert.ok(Math.abs(candles[0].volumeUsd - 6.3) < 1e-9);
});

test("labelHolder and computeTopHolders label Pool, LP Locker, Creator, Burn and compute top10Pct", () => {
  const ctx = { pool: POOL, creator: CREATOR, lpLocker: LOCKER };
  assert.equal(labelHolder(POOL, ctx), "Pool");
  assert.equal(labelHolder(LOCKER, ctx), "LP Locker");
  assert.equal(labelHolder(CREATOR, ctx), "Creator");
  assert.equal(labelHolder(DEAD_ADDRESS, ctx), "Burn");
  assert.equal(labelHolder(TRADER, ctx), null);

  const totalSupply = 1_000_000_000n * 10n ** 18n;
  const result = computeTopHolders(
    [
      { address: POOL, balance: 990_000_000n * 10n ** 18n },
      { address: CREATOR, balance: 10_000_000n * 10n ** 18n },
      { address: TRADER, balance: 0n },
    ],
    totalSupply,
    ctx,
  );
  assert.equal(result.holders.length, 2);
  assert.equal(result.holders[0].label, "Pool");
  assert.equal(result.holders[0].pct, 99);
  assert.equal(result.holders[1].label, "Creator");
  assert.equal(result.holders[1].pct, 1);
  // The pool is still listed (labeled "Pool") but is not counted in the top 10 share.
  assert.equal(result.top10Pct, 1);
});

test("usdVolumeToOkbWei and parseTimeframe handle valid and edge inputs", () => {
  assert.equal(usdVolumeToOkbWei(84, 84), 10n ** 18n);
  assert.equal(usdVolumeToOkbWei(0, 84), 0n);
  assert.equal(usdVolumeToOkbWei(84, 0), 0n);
  assert.equal(parseTimeframe("15m"), "15m");
  assert.equal(parseTimeframe("invalid"), "5m");
});

test("parseTimeframe accepts 1m and 5m alongside 15m, 1h, 4h, 1d and defaults to 5m", () => {
  assert.deepEqual([...TIMEFRAMES], ["1m", "5m", "15m", "1h", "4h", "1d"]);
  assert.equal(DEFAULT_TIMEFRAME, "5m");
  for (const tf of TIMEFRAMES) assert.equal(parseTimeframe(tf), tf);
  assert.equal(parseTimeframe("1M"), "1m");
  assert.equal(parseTimeframe(" 5m "), "5m");
  assert.equal(parseTimeframe("1D"), "1d");
  assert.equal(parseTimeframe(null), "5m");
  assert.equal(parseTimeframe(undefined), "5m");
  assert.equal(parseTimeframe("2m"), "5m");
});

test("timeframeGtPath maps every timeframe to the GeckoTerminal OHLCV endpoint with limit 200", () => {
  assert.equal(timeframeGtPath("1m"), "minute?aggregate=1&limit=200");
  assert.equal(timeframeGtPath("5m"), "minute?aggregate=5&limit=200");
  assert.equal(timeframeGtPath("15m"), "minute?aggregate=15&limit=200");
  assert.equal(timeframeGtPath("1h"), "hour?aggregate=1&limit=200");
  assert.equal(timeframeGtPath("4h"), "hour?aggregate=4&limit=200");
  assert.equal(timeframeGtPath("1d"), "day?aggregate=1&limit=200");
  assert.equal(timeframeSeconds("1m"), 60);
  assert.equal(timeframeSeconds("5m"), 300);
});

function tradeAt(timestamp: number, priceUsd: number, volumeUsd: number, n: number): MarketTrade {
  return {
    txHash: ("0x" + n.toString(16).padStart(64, "0")) as `0x${string}`,
    kind: "buy",
    trader: TRADER,
    tokenAmount: 1000,
    quoteAmount: 0.01,
    quoteSymbol: "OKB",
    volumeUsd,
    priceUsd,
    blockNumber: 1000 + n,
    timestamp,
    source: "onchain",
  };
}

test("candlesFromTrades buckets on-chain swaps into 1m and 5m candles", () => {
  const base = 1798416000; // divisible by 300
  const trades = [
    tradeAt(base + 10, 0.0000020, 1, 1),
    tradeAt(base + 50, 0.0000024, 2, 2),
    tradeAt(base + 70, 0.0000022, 3, 3),
    tradeAt(base + 310, 0.0000030, 4, 4),
  ];
  const oneMinute = candlesFromTrades(trades, "1m");
  assert.equal(oneMinute.length, 3);
  assert.deepEqual(oneMinute.map((c) => c.timestamp), [base, base + 60, base + 300]);
  assert.equal(oneMinute[0].open, 0.0000020);
  assert.equal(oneMinute[0].close, 0.0000024);
  assert.equal(oneMinute[0].high, 0.0000024);
  assert.equal(oneMinute[0].low, 0.0000020);
  assert.ok(Math.abs(oneMinute[0].volumeUsd - 3) < 1e-9);

  const fiveMinute = candlesFromTrades(trades, "5m");
  assert.equal(fiveMinute.length, 2);
  assert.deepEqual(fiveMinute.map((c) => c.timestamp), [base, base + 300]);
  assert.equal(fiveMinute[0].open, 0.0000020);
  assert.equal(fiveMinute[0].high, 0.0000024);
  assert.equal(fiveMinute[0].low, 0.0000020);
  assert.equal(fiveMinute[0].close, 0.0000022);
  assert.ok(Math.abs(fiveMinute[0].volumeUsd - 6) < 1e-9);
  assert.equal(fiveMinute[1].close, 0.0000030);
});

test("resolveOhlcv keeps dense GeckoTerminal candles and fills sparse ones from on-chain swaps", () => {
  const base = 1798416000;
  const trades = [0, 1, 2, 3, 4, 5].map((i) => tradeAt(base + i * 60 + 5, 0.0000020 + i * 0.0000001, 1, i + 1));

  // Sparse: GeckoTerminal returned a single 1m candle while swaps cover six buckets.
  const sparseGt = [{ timestamp: base + 120, open: 0.0000050, high: 0.0000055, low: 0.0000049, close: 0.0000052, volumeUsd: 9 }];
  const filled = resolveOhlcv(sparseGt, trades, "1m");
  assert.equal(filled.length, 6);
  const replaced = filled.find((c) => c.timestamp === base + 120);
  assert.ok(replaced);
  assert.equal(replaced.close, 0.0000052);
  assert.equal(filled[0].timestamp, base);

  // Empty GeckoTerminal response falls back entirely to on-chain buckets.
  const fallback = resolveOhlcv([], trades, "5m");
  assert.equal(fallback.length, 2);
  assert.deepEqual(fallback.map((c) => c.timestamp), [base, base + 300]);

  // Dense GeckoTerminal candles are returned untouched.
  const denseGt = [0, 1, 2, 3, 4, 5].map((i) => ({
    timestamp: base + i * 60,
    open: 0.0000030,
    high: 0.0000031,
    low: 0.0000029,
    close: 0.0000030,
    volumeUsd: 2,
  }));
  assert.equal(resolveOhlcv(denseGt, trades, "1m"), denseGt);

  // No trades and no GeckoTerminal candles yields an empty series.
  assert.deepEqual(resolveOhlcv([], [], "5m"), []);
});

test("several swaps in one transaction are all listed, so the list matches the trade count", () => {
  const swap = (kind: "buy" | "sell", tokenAmount: number, source: "geckoterminal" | "onchain", timestamp = 1798416010): MarketTrade => ({
    txHash: ("0x" + "3".repeat(64)) as `0x${string}`, kind, trader: TRADER, tokenAmount, quoteAmount: 0.05, quoteSymbol: "OKB", volumeUsd: 4.2, priceUsd: 0.0000027, blockNumber: 100, timestamp, source,
  });
  const both = [swap("buy", 1000, "geckoterminal"), swap("sell", 900, "geckoterminal")];
  assert.deepEqual(mergeTrades(both, []).map((t) => t.kind).sort(), ["buy", "sell"]);
  assert.equal(mergeTrades(both, [swap("buy", 1000, "onchain"), swap("sell", 900, "onchain")]).length, 2);
  // A source that saw only one of the swaps does not hide the other.
  assert.equal(mergeTrades([both[0]!], [swap("buy", 1000, "onchain"), swap("sell", 900, "onchain")]).length, 2);
  assert.equal(mergeTrades([swap("buy", 1000, "geckoterminal", 0)], [swap("buy", 1000, "onchain")])[0]!.timestamp, 1798416010);
});
