import assert from "node:assert/strict";
import test from "node:test";
import type { Address } from "viem";
import { computeMetricsResponse, formatUnitsTrimmed } from "../metrics/aggregate.ts";
import { MetricsRpcClient, scanLogsAdaptive, isRangeLimitError, MetricsRpcError } from "../metrics/rpcClient.ts";
import type { IndexedMetricsEvents, OnChainProtocolState } from "../metrics/types.ts";

const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
const USDC = "0x74b7F16337b8972027F6196A17a631aC6dE26d22" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const HIDDEN_V14 = "0xfaed1318beda95c48cb07b64d9c3bb84dec51777" as Address;
const TOKEN_STD = "0x1111111111111111111111111111111111111111" as Address;
const TOKEN_DIV = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN_USDC = "0x3333333333333333333333333333333333333333" as Address;
const MAIN_TOKEN = "0x9999999999999999999999999999999999999999" as Address;
const CREATOR = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const DIV_POOL = "0xdddddddddddddddddddddddddddddddddddddddd" as Address;
const POOL_1 = "0x0101010101010101010101010101010101010101" as Address;
const POOL_2 = "0x0202020202020202020202020202020202020202" as Address;
const POOL_3 = "0x0303030303030303030303030303030303030303" as Address;
const POOL_HIDDEN = "0x0404040404040404040404040404040404040404" as Address;

const NOW_SEC = 1_798_569_600; // 2026-12-29T18:40:00Z
const NOW_MS = NOW_SEC * 1000;
const TWO_DAYS_AGO = NOW_SEC - 2 * 86_400;
const ONE_HOUR_AGO = NOW_SEC - 3_600;

function baseState(overrides: Partial<OnChainProtocolState> = {}): OnChainProtocolState {
  return {
    latestBlock: 79_800_000n,
    latestTimestamp: NOW_SEC,
    launchFeeOKB: 10n ** 16n, // 0.01 OKB
    wokb: WOKB,
    mainToken: ZERO,
    mainTokenLocked: false,
    mainTokenDecimals: 18,
    pendingBuybackOKB: 5n * 10n ** 17n, // 0.5 OKB
    pendingBuybackByQuote: { [USDC.toLowerCase()]: 25_000_000n }, // 25 USDC
    totalOkbSpentOnBuybacks: 0n,
    totalMainTokenBurned: 0n,
    feeBps: 100,
    creatorBps: 7000,
    treasuryBps: 1000,
    buybackBps: 2000,
    tokens: [
      {
        address: TOKEN_STD,
        creator: CREATOR,
        feeRecipient: CREATOR,
        pool: POOL_1,
        quote: WOKB,
        quoteDecimals: 18,
        tokenIsToken0: true,
        extraTaxBps: 0,
        createdAt: TWO_DAYS_AGO,
        dividendPool: null,
      },
      {
        address: TOKEN_DIV,
        creator: CREATOR,
        feeRecipient: DIV_POOL,
        pool: POOL_2,
        quote: WOKB,
        quoteDecimals: 18,
        tokenIsToken0: false,
        extraTaxBps: 200,
        createdAt: ONE_HOUR_AGO,
        dividendPool: DIV_POOL,
      },
      {
        address: TOKEN_USDC,
        creator: CREATOR,
        feeRecipient: CREATOR,
        pool: POOL_3,
        quote: USDC,
        quoteDecimals: 6,
        tokenIsToken0: true,
        extraTaxBps: 0,
        createdAt: ONE_HOUR_AGO,
        dividendPool: null,
      },
      {
        address: HIDDEN_V14,
        creator: CREATOR,
        feeRecipient: CREATOR,
        pool: POOL_HIDDEN,
        quote: WOKB,
        quoteDecimals: 18,
        tokenIsToken0: true,
        extraTaxBps: 0,
        createdAt: ONE_HOUR_AGO,
        dividendPool: null,
      },
    ],
    quotes: [
      { address: WOKB, symbol: "OKB", decimals: 18, isNativeOkb: true },
      { address: USDC, symbol: "USDC", decimals: 6, isNativeOkb: false },
    ],
    dividendPools: [
      {
        launchToken: TOKEN_DIV,
        pool: DIV_POOL,
        rewardAsset: ZERO,
        totalReceived: 7n * 10n ** 17n, // matches routed creatorShare below
        totalClaimed: 2n * 10n ** 17n,
        roundCount: 2n,
      },
    ],
    ...overrides,
  };
}

function baseEvents(overrides: Partial<IndexedMetricsEvents> = {}): IndexedMetricsEvents {
  return {
    feeRouted: [
      // Hidden token fee -> must be excluded
      {
        kind: "okb",
        token: HIDDEN_V14,
        quote: WOKB,
        feeRecipient: CREATOR,
        totalFee: 10n * 10n ** 18n,
        creatorShare: 7n * 10n ** 18n,
        treasuryShare: 1n * 10n ** 18n,
        buybackShare: 2n * 10n ** 18n,
        blockNumber: 79_799_000n,
        timestamp: ONE_HOUR_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000001",
        logIndex: 0,
      },
      // Standard OKB token fee 2 days ago (2 OKB @ $50 = $100)
      {
        kind: "okb",
        token: TOKEN_STD,
        quote: WOKB,
        feeRecipient: CREATOR,
        totalFee: 2n * 10n ** 18n,
        creatorShare: 14n * 10n ** 17n,
        treasuryShare: 2n * 10n ** 17n,
        buybackShare: 4n * 10n ** 17n,
        blockNumber: 79_700_000n,
        timestamp: TWO_DAYS_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000002",
        logIndex: 0,
      },
      // Dividend OKB token fee 1 hour ago (1 OKB @ $50 = $50 -> 0.7 OKB to holderUsd)
      {
        kind: "okb",
        token: TOKEN_DIV,
        quote: WOKB,
        feeRecipient: DIV_POOL,
        totalFee: 1n * 10n ** 18n,
        creatorShare: 7n * 10n ** 17n,
        treasuryShare: 1n * 10n ** 17n,
        buybackShare: 2n * 10n ** 17n,
        blockNumber: 79_799_500n,
        timestamp: ONE_HOUR_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000003",
        logIndex: 0,
      },
      // USDC token fee 1 hour ago (10 USDC @ $1 = $10)
      {
        kind: "quote",
        token: TOKEN_USDC,
        quote: USDC,
        feeRecipient: CREATOR,
        totalFee: 10_000_000n,
        creatorShare: 7_000_000n,
        treasuryShare: 1_000_000n,
        buybackShare: 2_000_000n,
        blockNumber: 79_799_600n,
        timestamp: ONE_HOUR_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000004",
        logIndex: 0,
      },
    ],
    swaps: [
      // Hidden swap -> excluded
      {
        pool: POOL_HIDDEN,
        token: HIDDEN_V14,
        quote: WOKB,
        quoteVolume: 100n * 10n ** 18n,
        blockNumber: 79_799_001n,
        timestamp: ONE_HOUR_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000010",
        logIndex: 0,
      },
      // 2 days ago: 10 OKB volume = $500
      {
        pool: POOL_1,
        token: TOKEN_STD,
        quote: WOKB,
        quoteVolume: 10n * 10n ** 18n,
        blockNumber: 79_700_001n,
        timestamp: TWO_DAYS_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000011",
        logIndex: 0,
      },
      // 1 hour ago: 200 USDC volume = $200
      {
        pool: POOL_3,
        token: TOKEN_USDC,
        quote: USDC,
        quoteVolume: 200_000_000n,
        blockNumber: 79_799_601n,
        timestamp: ONE_HOUR_AGO,
        txHash: "0x0000000000000000000000000000000000000000000000000000000000000012",
        logIndex: 0,
      },
    ],
    buybacks: [],
    launchFeeUpdates: [],
    dividendEvents: [],
    scannedFromBlock: 79_700_000n,
    scannedToBlock: 79_800_000n,
    completeHistory: true,
    ...overrides,
  };
}

test("formatUnitsTrimmed formats whole and fractional token units without trailing zeros", () => {
  assert.equal(formatUnitsTrimmed(0n, 18), "0");
  assert.equal(formatUnitsTrimmed(10n ** 16n, 18), "0.01");
  assert.equal(formatUnitsTrimmed(2n * 10n ** 18n, 18), "2");
  assert.equal(formatUnitsTrimmed(25_500_000n, 6), "25.5");
});

test("computeMetricsResponse excludes hidden tokens, splits creator vs holder dividends, and computes inactive buyback reserve", () => {
  const res = computeMetricsResponse({
    state: baseState(),
    events: baseEvents(),
    usdPricesByAddress: {
      [WOKB.toLowerCase()]: 50,
      [USDC.toLowerCase()]: 1,
    },
    nowMs: NOW_MS,
  });

  // 3 visible launches (HIDDEN_V14 excluded)
  assert.equal(res.totals.launches, 3);
  assert.equal(res.totals.launchFeesUsd, 1.5); // 3 * 0.01 OKB * $50
  assert.equal(res.totals.trades, 2);
  assert.equal(res.totals.volumeUsd, 700); // $500 + $200

  // Fees: $100 (STD) + $50 (DIV) + $10 (USDC) = $160
  assert.equal(res.totals.feesUsd, 160);
  assert.equal(res.totals.treasuryUsd, 16);
  assert.equal(res.totals.buybackUsd, 32);
  assert.equal(res.totals.creatorUsd, 77); // $70 (STD) + $7 (USDC)
  assert.equal(res.totals.holderUsd, 35); // $35 (DIV)

  // last24h: 2 launches (TOKEN_DIV, TOKEN_USDC), 1 trade ($200), $60 fees ($50 DIV + $10 USDC)
  assert.equal(res.last24h.launches, 2);
  assert.equal(res.last24h.launchFeesUsd, 1); // 2 * 0.01 * $50
  assert.equal(res.last24h.trades, 1);
  assert.equal(res.last24h.volumeUsd, 200);
  assert.equal(res.last24h.feesUsd, 60);
  assert.equal(res.last24h.treasuryUsd, 6);
  assert.equal(res.last24h.buybackUsd, 12);
  assert.equal(res.last24h.creatorUsd, 7);
  assert.equal(res.last24h.holderUsd, 35);

  // daily: 2 days sorted ascending
  assert.equal(res.daily.length, 2);
  assert.ok(res.daily[0]!.date < res.daily[1]!.date);
  assert.equal(res.daily[0]!.launches, 1);
  assert.equal(res.daily[0]!.feesUsd, 100);
  assert.equal(res.daily[1]!.launches, 2);
  assert.equal(res.daily[1]!.feesUsd, 60);

  // byAsset: OKB ($150) then USDC ($10)
  assert.equal(res.byAsset.length, 2);
  assert.equal(res.byAsset[0]!.symbol, "OKB");
  assert.equal(res.byAsset[0]!.fees, "3");
  assert.equal(res.byAsset[0]!.treasury, "0.3");
  assert.equal(res.byAsset[0]!.buybackReserve, "0.5");
  assert.equal(res.byAsset[0]!.feesUsd, 150);
  assert.equal(res.byAsset[1]!.symbol, "USDC");
  assert.equal(res.byAsset[1]!.fees, "10");
  assert.equal(res.byAsset[1]!.treasury, "1");
  assert.equal(res.byAsset[1]!.buybackReserve, "25");
  assert.equal(res.byAsset[1]!.feesUsd, 10);

  // buyback inactive: real reserveUsd = 0.5 * $50 + 25 * $1 = $50, bought/burned = 0
  assert.equal(res.buyback.active, false);
  assert.equal(res.buyback.mainToken, null);
  assert.equal(res.buyback.reserveUsd, 50);
  assert.equal(res.buyback.spentUsd, 0);
  assert.equal(res.buyback.tokensBought, "0");
  assert.equal(res.buyback.tokensBurned, "0");
  assert.equal(res.buyback.percentSupplyBurned, 0);
  assert.deepEqual(res.buyback.recent, []);

  assert.deepEqual(res.split, {
    feeBps: 100,
    creatorBps: 7000,
    treasuryBps: 1000,
    buybackBps: 2000,
  });
});

test("computeMetricsResponse handles active buyback, percent of 1B supply, and deduplicates QuoteBuybackAndBurn", () => {
  const txQuote = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
  const txOkb = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;

  const res = computeMetricsResponse({
    state: baseState({
      mainToken: MAIN_TOKEN,
      mainTokenLocked: true,
      totalOkbSpentOnBuybacks: 4n * 10n ** 18n, // 4 OKB @ $50 = $200
      totalMainTokenBurned: 12_500_000n * 10n ** 18n, // 12.5M = 1.25% of 1B
    }),
    events: baseEvents({
      buybacks: [
        // Inner BuybackAndBurn in same tx as QuoteBuybackAndBurn -> must be deduplicated
        {
          kind: "okb",
          quote: WOKB,
          spent: 2n * 10n ** 18n,
          okbEquivalent: 2n * 10n ** 18n,
          tokensBurned: 5_000_000n * 10n ** 18n,
          blockNumber: 79_799_800n,
          timestamp: ONE_HOUR_AGO + 10,
          txHash: txQuote,
          logIndex: 3,
        },
        {
          kind: "quote",
          quote: USDC,
          spent: 100_000_000n, // 100 USDC
          okbEquivalent: 2n * 10n ** 18n,
          tokensBurned: 5_000_000n * 10n ** 18n,
          blockNumber: 79_799_800n,
          timestamp: ONE_HOUR_AGO + 10,
          txHash: txQuote,
          logIndex: 4,
        },
        {
          kind: "okb",
          quote: WOKB,
          spent: 2n * 10n ** 18n,
          okbEquivalent: 2n * 10n ** 18n,
          tokensBurned: 7_500_000n * 10n ** 18n,
          blockNumber: 79_799_900n,
          timestamp: ONE_HOUR_AGO + 60,
          txHash: txOkb,
          logIndex: 1,
        },
      ],
    }),
    usdPricesByAddress: {
      [WOKB.toLowerCase()]: 50,
      [USDC.toLowerCase()]: 1,
    },
    nowMs: NOW_MS,
  });

  assert.equal(res.buyback.active, true);
  assert.equal(res.buyback.mainToken, MAIN_TOKEN);
  assert.equal(res.buyback.spentUsd, 200);
  assert.equal(res.buyback.tokensBought, "12500000");
  assert.equal(res.buyback.tokensBurned, "12500000");
  assert.equal(res.buyback.percentSupplyBurned, 1.25);
  assert.equal(res.buyback.recent.length, 2);
  assert.equal(res.buyback.recent[0]!.txHash, txOkb);
  assert.equal(res.buyback.recent[0]!.spentSymbol, "OKB");
  assert.equal(res.buyback.recent[1]!.txHash, txQuote);
  assert.equal(res.buyback.recent[1]!.spent, "100");
  assert.equal(res.buyback.recent[1]!.spentSymbol, "USDC");
});

test("computeMetricsResponse returns null USD values when live price is missing for non-zero amounts", () => {
  const res = computeMetricsResponse({
    state: baseState(),
    events: baseEvents(),
    usdPricesByAddress: { [USDC.toLowerCase()]: 1 }, // OKB price missing
    nowMs: NOW_MS,
  });

  assert.equal(res.totals.feesUsd, null);
  assert.equal(res.totals.launchFeesUsd, null);
  assert.equal(res.buyback.reserveUsd, null);
  const usdcRow = res.byAsset.find((a) => a.symbol === "USDC");
  const okbRow = res.byAsset.find((a) => a.symbol === "OKB");
  assert.equal(usdcRow?.feesUsd, 10);
  assert.equal(okbRow?.feesUsd, null);
});

test("MetricsRpcClient fails over on HTTP 403 and scanLogsAdaptive halves range on -32602", async () => {
  assert.equal(
    isRangeLimitError(new MetricsRpcError("block range greater than 100 max", { code: -32602 })),
    true,
  );

  const calls: Array<{ url: string; method: string; from?: string; to?: string }> = [];
  const mockFetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body || "{}")) as { method: string; params: Array<{ fromBlock?: string; toBlock?: string }> };
    calls.push({ url: input, method: body.method, from: body.params[0]?.fromBlock, to: body.params[0]?.toBlock });

    // Primary endpoint returns 403
    if (input === "https://primary.invalid") {
      return new Response("Forbidden", { status: 403 });
    }
    // Secondary enforces max 50-block range
    if (body.method === "eth_getLogs") {
      const from = BigInt(body.params[0]!.fromBlock!);
      const to = BigInt(body.params[0]!.toBlock!);
      if (to - from + 1n > 50n) {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "block range greater than 50 max" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x100" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const client = new MetricsRpcClient({
    urls: ["https://primary.invalid", "https://backup.invalid"],
    fetchFn: mockFetch,
    sleep: async () => {},
  });

  const scan = await scanLogsAdaptive(client, {
    fromBlock: 1n,
    toBlock: 100n,
    addresses: [WOKB],
    maxChunkSize: 100n,
    concurrency: 1,
  });

  assert.equal(scan.complete, true);
  assert.equal(scan.logs.length, 0);
  // First call failed on primary (403), then backup failed range > 50, then split into 1..50 and 51..100
  assert.ok(calls.some((c) => c.url === "https://primary.invalid"));
  assert.ok(calls.filter((c) => c.url === "https://backup.invalid").length >= 3);
});
