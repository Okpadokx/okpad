import test from "node:test";
import assert from "node:assert/strict";
import {
  MarketDataError,
  XLAYER_MAINNET_CHAIN_ID,
  getLivePoolMarketStats,
  getLivePoolRecentTrades,
} from "../dist/index.js";

const OKTEST_POOL = "0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596";
const OKTEST_TOKEN = "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";

const SAMPLE_POOL_RESPONSE = {
  data: {
    id: "x-layer_" + OKTEST_POOL.toLowerCase(),
    type: "pool",
    attributes: {
      base_token_price_usd: "0.00000265815338363989",
      base_token_price_native_currency: "0.0000000319496018466057",
      quote_token_price_usd: "84.04",
      address: OKTEST_POOL.toLowerCase(),
      name: "OKTEST / WOKB 1%",
      pool_name: "OKTEST / WOKB",
      pool_created_at: "2026-12-27T23:56:38Z",
      fdv_usd: "2658.153384",
      market_cap_usd: null,
      reserve_in_usd: "2728.1763",
      price_change_percentage: { h1: "0.5", h6: "-1.2", h24: "-2.117" },
      volume_usd: { h24: "8.3595845303" },
      transactions: {
        h24: { buys: 1, sells: 2, buyers: 1, sellers: 1, unique_traders: 1 },
      },
    },
    relationships: {
      base_token: { data: { id: "x-layer_" + OKTEST_TOKEN.toLowerCase(), type: "token" } },
      quote_token: { data: { id: "x-layer_" + WOKB.toLowerCase(), type: "token" } },
    },
  },
};

test("getLivePoolMarketStats parses GeckoTerminal pool payload cleanly", async () => {
  let requestedUrl = "";
  const mockFetch = async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify(SAMPLE_POOL_RESPONSE), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const stats = await getLivePoolMarketStats(OKTEST_POOL.toLowerCase(), { fetchImpl: mockFetch });
  assert.ok(requestedUrl.endsWith("/pools/" + OKTEST_POOL.toLowerCase()));
  assert.equal(stats.source, "geckoterminal");
  assert.equal(stats.network, "x-layer");
  assert.equal(stats.chainId, XLAYER_MAINNET_CHAIN_ID);
  assert.equal(stats.poolAddress, OKTEST_POOL);
  assert.equal(stats.baseTokenAddress, OKTEST_TOKEN);
  assert.equal(stats.quoteTokenAddress, WOKB);
  assert.equal(stats.name, "OKTEST / WOKB 1%");
  assert.equal(stats.volume24hUsd, 8.3595845303);
  assert.equal(stats.priceChange24hPct, -2.117);
  assert.equal(stats.priceChange1hPct, 0.5);
  assert.equal(stats.priceChange6hPct, -1.2);
  assert.equal(stats.fdvUsd, 2658.153384);
  assert.equal(stats.marketCapUsd, null);
  assert.equal(stats.reserveUsd, 2728.1763);
  assert.deepEqual(stats.txns24h, {
    buys: 1,
    sells: 2,
    total: 3,
    buyers: 1,
    sellers: 1,
    uniqueTraders: 1,
  });
});

test("getLivePoolMarketStats handles invalid address, HTTP errors, bad JSON, and timeouts", async () => {
  await assert.rejects(
    () => getLivePoolMarketStats("0xinvalid"),
    (err) => err instanceof MarketDataError && err.code === "INVALID_ADDRESS",
  );

  await assert.rejects(
    () =>
      getLivePoolMarketStats(OKTEST_POOL, {
        fetchImpl: async () => new Response("not found", { status: 404 }),
      }),
    (err) => err instanceof MarketDataError && err.code === "NOT_FOUND" && err.status === 404,
  );

  await assert.rejects(
    () =>
      getLivePoolMarketStats(OKTEST_POOL, {
        fetchImpl: async () => new Response("rate limited", { status: 429 }),
      }),
    (err) => err instanceof MarketDataError && err.code === "RATE_LIMITED" && err.status === 429,
  );

  await assert.rejects(
    () =>
      getLivePoolMarketStats(OKTEST_POOL, {
        fetchImpl: async () => new Response("server err", { status: 503 }),
      }),
    (err) => err instanceof MarketDataError && err.code === "UPSTREAM_ERROR" && err.status === 503,
  );

  await assert.rejects(
    () =>
      getLivePoolMarketStats(OKTEST_POOL, {
        fetchImpl: async () => new Response("{bad", { status: 200 }),
      }),
    (err) => err instanceof MarketDataError && err.code === "INVALID_RESPONSE",
  );

  await assert.rejects(
    () =>
      getLivePoolMarketStats(OKTEST_POOL, {
        timeoutMs: 20,
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => {
              const e = new Error("aborted");
              e.name = "AbortError";
              reject(e);
            });
          }),
      }),
    (err) => err instanceof MarketDataError && err.code === "TIMEOUT",
  );
});

test("getLivePoolRecentTrades parses GeckoTerminal trade rows", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          {
            id: "trade-1",
            type: "trade",
            attributes: {
              tx_hash: "0xabc",
              block_number: 79650000,
              block_timestamp: "2026-12-28T01:00:00Z",
              kind: "buy",
              volume_in_usd: "4.20",
              price_from_in_usd: "84.0",
              price_to_in_usd: "0.0000027",
              from_token_amount: "0.05",
              to_token_amount: "1555555.5",
              tx_from_address: "0x1111111111111111111111111111111111111111",
            },
          },
        ],
      }),
      { status: 200 },
    );

  const trades = await getLivePoolRecentTrades(OKTEST_POOL, { fetchImpl: mockFetch });
  assert.equal(trades.length, 1);
  assert.equal(trades[0].txHash, "0xabc");
  assert.equal(trades[0].kind, "buy");
  assert.equal(trades[0].volumeUsd, 4.2);
  assert.equal(trades[0].blockNumber, 79650000);
});
