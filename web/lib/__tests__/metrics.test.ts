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
    // 0.5 OKB from visible tokens + 2 OKB buyback share of the hidden 10 OKB fee below
    pendingBuybackOKB: 25n * 10n ** 17n,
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

import {
  FileMetricsCheckpointStore,
  MemoryMetricsCheckpointStore,
  deserializeCheckpoint,
  serializeCheckpoint,
} from "../metrics/checkpointStore.ts";
import { metricsDividendFactoryAbi, metricsDividendPoolAbi } from "../metrics/abis.ts";
import { computeProtocolRevenue } from "../../components/analytics/formatters.ts";
import { parseMetricsResponse } from "../../components/analytics/types.ts";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";

test("treasuryUsd strictly excludes launchFeesUsd so computeProtocolRevenue never double-counts", () => {
  const nowMs = 1_798_565_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const state = baseState({
    launchFeeOKB: 10n ** 16n, // 0.01 OKB = $0.50 at $50/OKB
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
        createdAt: nowSec - 600,
        dividendPool: null,
      },
    ],
  });

  const result = computeMetricsResponse({
    state,
    events: {
      feeRouted: [
        {
          kind: "okb",
          token: TOKEN_STD,
          quote: WOKB,
          feeRecipient: CREATOR,
          totalFee: 10n ** 18n, // 1 OKB ($50)
          creatorShare: 7n * 10n ** 17n, // $35
          treasuryShare: 1n * 10n ** 17n, // $5
          buybackShare: 2n * 10n ** 17n, // $10
          blockNumber: 100n,
          timestamp: nowSec - 300,
          txHash: "0x1111111111111111111111111111111111111111111111111111111111111111",
          logIndex: 0,
        },
      ],
      swaps: [],
      buybacks: [],
      launchFeeUpdates: [],
      dividendEvents: [],
      scannedFromBlock: 1n,
      scannedToBlock: 100n,
      deployBlock: 1n,
      completeHistory: true,
      storageKind: "kv",
    },
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50 },
    nowMs,
  });

  assert.equal(result.totals.treasuryUsd, 5);
  assert.equal(result.totals.buybackUsd, 10);
  assert.equal(result.totals.launchFeesUsd, 0.5);
  // Protocol revenue = treasury (5) + buyback (10) + launchFees (0.5) = 15.5 (no double-counting!)
  assert.equal(computeProtocolRevenue(result.totals), 15.5);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.percentScanned, 100);
});

test("partial history exposes coverage.complete=false and parses cleanly in UI parser", () => {
  const state = baseState({ latestBlock: 20_000n });
  const result = computeMetricsResponse({
    state,
    events: {
      feeRouted: [],
      swaps: [],
      buybacks: [],
      launchFeeUpdates: [],
      dividendEvents: [],
      scannedFromBlock: 15_001n,
      scannedToBlock: 20_000n,
      deployBlock: 10_001n,
      completeHistory: false,
      storageKind: "file",
    },
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50 },
    nowMs: 1_798_565_000_000,
  });

  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.scannedBlocks, 5000);
  assert.equal(result.coverage.totalBlocks, 10000);
  assert.equal(result.coverage.percentScanned, 50);
  assert.ok(result.coverage.note && result.coverage.note.includes("Partial history"));

  const parsed = parseMetricsResponse(result);
  assert.equal(parsed.coverage?.complete, false);
  assert.equal(parsed.coverage?.percentScanned, 50);
  assert.equal(parsed.coverage?.storage, "file");
});

test("dead-address buyback computes percent burned against 1B original supply and excludes dead balance from circulating", () => {
  const oneBillion = 1_000_000_000n * 10n ** 18n;
  const burned = 25_000_000n * 10n ** 18n; // 2.5% sent to 0x...dEaD; totalSupply stays 1B!
  const state = baseState({
    mainToken: "0x9999999999999999999999999999999999999999",
    mainTokenLocked: true,
    mainTokenDecimals: 18,
    mainTokenTotalSupply: oneBillion,
    mainTokenDeadBalance: burned,
    totalMainTokenBurned: burned,
    totalOkbSpentOnBuybacks: 10n * 10n ** 18n,
  });

  const result = computeMetricsResponse({
    state,
    events: {
      feeRouted: [],
      swaps: [],
      buybacks: [],
      launchFeeUpdates: [],
      dividendEvents: [],
      scannedFromBlock: 1n,
      scannedToBlock: 100n,
      deployBlock: 1n,
      completeHistory: true,
    },
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50 },
    nowMs: 1_798_565_000_000,
  });

  assert.equal(result.buyback.active, true);
  assert.equal(result.buyback.tokensBurned, "25000000");
  assert.equal(result.buyback.percentSupplyBurned, 2.5);
  assert.equal(result.buyback.circulatingSupply, "975000000");
});

test("checkpointStore serializes/deserializes bigints and persists across FileMetricsCheckpointStore loads", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "okpad-metrics-test-"));
  try {
    const store = new FileMetricsCheckpointStore(tmpDir);
    const scopeKey = "mainnet:0x1:0x2:100:public";
    await store.save({
      version: 1,
      scopeKey,
      oldestScanned: 500n,
      newestScanned: 999n,
      completeHistory: false,
      feeRouted: [
        [
          "0xabc:0",
          {
            kind: "okb",
            token: TOKEN_STD,
            quote: WOKB,
            feeRecipient: CREATOR,
            totalFee: 12345n,
            creatorShare: 8641n,
            treasuryShare: 1234n,
            buybackShare: 2470n,
            blockNumber: 750n,
            timestamp: 1700000000,
            txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            logIndex: 0,
          },
        ],
      ],
      swaps: [],
      buybacks: [],
      launchFeeUpdates: [],
      dividendEvents: [],
      savedAtMs: 1700000100000,
    });

    const loaded = await store.load(scopeKey);
    assert.ok(loaded);
    assert.equal(loaded.oldestScanned, 500n);
    assert.equal(loaded.newestScanned, 999n);
    assert.equal(loaded.completeHistory, false);
    assert.equal(loaded.feeRouted.length, 1);
    assert.equal(loaded.feeRouted[0]![1].totalFee, 12345n);

    // Scope mismatch returns null
    const raw = serializeCheckpoint(loaded);
    assert.equal(deserializeCheckpoint(raw, "other-scope"), null);

    const mem = new MemoryMetricsCheckpointStore();
    await mem.save(loaded);
    const memLoaded = await mem.load(scopeKey);
    assert.equal(memLoaded?.newestScanned, 999n);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("dividend ABIs align with HolderDividendPool.sol and IHolderDividendFactory.sol", () => {
  const poolDeployed = metricsDividendFactoryAbi.find(
    (item) => item.type === "event" && item.name === "PoolDeployed",
  );
  assert.ok(poolDeployed && poolDeployed.type === "event");
  assert.equal(poolDeployed.inputs.length, 4);

  const poolNames = new Set<string>(
    metricsDividendPoolAbi.filter((i) => "name" in i).map((i) => String(i.name)),
  );
  for (const required of [
    "roundCount",
    "roundInfo",
    "currentRoundInfo",
    "totalReceived",
    "totalClaimed",
    "RewardsSynced",
    "RewardStreamUpdated",
    "RewardsClaimed",
    "PayoutFailed",
    "ExpiredPayoutReclaimed",
  ]) {
    assert.ok(poolNames.has(required), `Missing ${required} in metricsDividendPoolAbi`);
  }
});

test("scanLogsAdaptive tracks only contiguous completed chunks on budget cutoff (no holes)", async () => {
  let calls = 0;
  const fakeFetch = async (_url: string, init?: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init?.body ?? "{}")) as { params?: Array<{ fromBlock: string; toBlock: string }> };
    const fromNum = Number(BigInt(body.params?.[0]?.fromBlock ?? "0x0"));
    // Make every chunk take 15ms so 10 chunks (1..1000) cannot finish in a 25ms budget
    await new Promise((r) => setTimeout(r, fromNum === 801 ? 35 : 15));
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }), { status: 200 });
  };

  const client = new MetricsRpcClient({ urls: ["https://fake.local"], fetchFn: fakeFetch, maxRetries: 1 });
  const res = await scanLogsAdaptive(client, {
    fromBlock: 1n,
    toBlock: 1000n,
    addresses: [TOKEN_STD],
    maxChunkSize: 100n,
    concurrency: 2,
    newestFirst: true,
    budgetMs: 25,
  });

  assert.equal(res.complete, false);
  assert.ok(calls >= 2);
  assert.equal(res.hasScanned, true);
  assert.equal(res.scannedToBlock, 1000n);
  assert.ok(res.scannedFromBlock > 1n);
});

test("public buyback reserve excludes hidden verification tokens and matches zero public fees", () => {
  const hiddenOnly = baseState({
    tokens: baseState().tokens.filter((t) => t.address === HIDDEN_V14),
    pendingBuybackOKB: 331_236_241_109_530n,
    pendingBuybackByQuote: {},
    dividendPools: [],
  });
  const hiddenFee = {
    kind: "okb" as const,
    token: HIDDEN_V14,
    quote: WOKB,
    feeRecipient: CREATOR,
    totalFee: 1_656_181_205_547_650n,
    creatorShare: 1_159_326_843_883_355n,
    treasuryShare: 165_618_120_554_765n,
    buybackShare: 331_236_241_109_530n,
    blockNumber: 79_796_187n,
    timestamp: ONE_HOUR_AGO,
    txHash: "0x00000000000000000000000000000000000000000000000000000000000000aa" as const,
    logIndex: 0,
  };
  const prices = { [WOKB.toLowerCase()]: 85, [USDC.toLowerCase()]: 1 };
  const pub = computeMetricsResponse({
    state: hiddenOnly,
    events: baseEvents({ feeRouted: [hiddenFee], swaps: [] }),
    usdPricesByAddress: prices,
    nowMs: NOW_MS,
  });
  assert.equal(pub.totals.feesUsd, 0);
  assert.equal(pub.totals.launches, 0);
  assert.equal(pub.buyback.reserveUsd, 0);
  assert.equal(pub.byAsset.find((a) => a.symbol === "OKB")?.buybackReserve, "0");

  const all = computeMetricsResponse({
    state: hiddenOnly,
    events: baseEvents({ feeRouted: [hiddenFee], swaps: [] }),
    usdPricesByAddress: prices,
    nowMs: NOW_MS,
    includeHiddenTokens: true,
  });
  assert.equal(all.byAsset.find((a) => a.symbol === "OKB")?.buybackReserve, "0.00033123624110953");

  const partial = computeMetricsResponse({
    state: hiddenOnly,
    events: baseEvents({ feeRouted: [], swaps: [], completeHistory: false }),
    usdPricesByAddress: prices,
    nowMs: NOW_MS,
  });
  assert.equal(partial.buyback.reserveUsd, 0);
});

test("swap rollups from compact snapshots count toward total and daily volume but not hidden tokens", () => {
  const date = new Date(TWO_DAYS_AGO * 1000).toISOString().slice(0, 10);
  const res = computeMetricsResponse({
    state: baseState(),
    events: baseEvents({
      swapRollups: [
        { date, token: TOKEN_STD, quote: WOKB, quoteVolume: 4n * 10n ** 18n, trades: 3 },
        { date, token: HIDDEN_V14, quote: WOKB, quoteVolume: 9n * 10n ** 18n, trades: 5 },
      ],
    }),
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50, [USDC.toLowerCase()]: 1 },
    nowMs: NOW_MS,
  });
  assert.equal(res.totals.volumeUsd, 900);
  assert.equal(res.totals.trades, 5);
  assert.equal(res.daily.find((d) => d.date === date)?.volumeUsd, 700);
  assert.equal(res.last24h.volumeUsd, 200);
});

test("scanLogsAdaptive drops logs outside the contiguous scanned range (ascending split chunk and holes)", async () => {
  const mkLog = (block: number, idx: number) => ({
    address: TOKEN_STD,
    topics: [],
    data: "0x",
    blockNumber: "0x" + block.toString(16),
    blockHash: "0x" + "00".repeat(32),
    transactionHash: "0x" + idx.toString(16).padStart(64, "0"),
    transactionIndex: "0x0",
    logIndex: "0x" + idx.toString(16),
  });
  // Chunks of 100 over blocks 1..1000. Chunk 201-300 reports a range limit and splits into
  // 201-250 and 251-300; the right half is slow and misses the budget. Chunk 501-600 is slow too,
  // but later chunks (e.g. 601-700) may finish first.
  const fakeFetch = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { params?: Array<{ fromBlock: string; toBlock: string }> };
    const from = Number(BigInt(body.params?.[0]?.fromBlock ?? "0x0"));
    const to = Number(BigInt(body.params?.[0]?.toBlock ?? "0x0"));
    if (from === 201 && to === 300) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "block range too large" } }), { status: 200 });
    }
    const slow = (from === 251 && to === 300) || (from === 501 && to === 600);
    await new Promise((r) => setTimeout(r, slow ? 400 : 40));
    const logs = [mkLog(from + 9, from), mkLog(to - 5, from + 1)];
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: logs }), { status: 200 });
  };
  const client = new MetricsRpcClient({ urls: ["https://fake.local"], fetchFn: fakeFetch, maxRetries: 1 });
  const res = await scanLogsAdaptive(client, {
    fromBlock: 1n,
    toBlock: 1000n,
    addresses: [TOKEN_STD],
    maxChunkSize: 100n,
    concurrency: 1,
    newestFirst: false,
    budgetMs: 100,
  });
  assert.equal(res.complete, false);
  assert.equal(res.hasScanned, true);
  assert.equal(res.scannedFromBlock, 1n);
  assert.ok(res.scannedToBlock < 300n, "scan should stop before the slow split half, got " + res.scannedToBlock);
  assert.ok(res.logs.length > 0);
  for (const log of res.logs) {
    const bn = BigInt(log.blockNumber);
    assert.ok(
      bn >= res.scannedFromBlock && bn <= res.scannedToBlock,
      "log at block " + bn + " is outside recorded range " + res.scannedFromBlock + "-" + res.scannedToBlock,
    );
  }
});

test("scanLogsAdaptive returns no logs when nothing could be recorded as scanned", async () => {
  const fakeFetch = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { params?: Array<{ fromBlock: string; toBlock: string }> };
    const from = Number(BigInt(body.params?.[0]?.fromBlock ?? "0x0"));
    // Newest chunk (901-1000) is slow; older chunks finish quickly.
    await new Promise((r) => setTimeout(r, from === 901 ? 300 : 5));
    const log = {
      address: TOKEN_STD, topics: [], data: "0x",
      blockNumber: "0x" + (from + 1).toString(16), blockHash: "0x" + "00".repeat(32),
      transactionHash: "0x" + from.toString(16).padStart(64, "0"), transactionIndex: "0x0", logIndex: "0x0",
    };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [log] }), { status: 200 });
  };
  const client = new MetricsRpcClient({ urls: ["https://fake.local"], fetchFn: fakeFetch, maxRetries: 1 });
  // Jump the clock past the budget right after the deadline is computed, so no chunk completes.
  const realNow = Date.now;
  let calls = 0;
  Date.now = () => {
    calls++;
    return calls <= 1 ? realNow() : realNow() + 60_000;
  };
  let res;
  try {
    res = await scanLogsAdaptive(client, {
      fromBlock: 1n,
      toBlock: 1000n,
      addresses: [TOKEN_STD],
      maxChunkSize: 100n,
      concurrency: 1,
      newestFirst: true,
      budgetMs: 50,
    });
  } finally {
    Date.now = realNow;
  }
  assert.equal(res.hasScanned, false);
  assert.deepEqual(res.logs, []);
});

test("daily chart revenue includes launch fees so it matches headline revenue", async () => {
  const { computeProtocolRevenue, computeDailyRevenue } = await import("../../components/analytics/formatters.ts");
  const res = computeMetricsResponse({
    state: baseState(),
    events: baseEvents(),
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50, [USDC.toLowerCase()]: 1 },
    nowMs: NOW_MS,
  });
  const sum = (vals: Array<number | null>) => vals.reduce<number>((a, v) => a + (v ?? 0), 0);
  const dailyRevenue = sum(res.daily.map((d) => computeDailyRevenue(d)));
  const headline = computeProtocolRevenue(res.totals);
  assert.ok(headline !== null && headline > 0);
  assert.ok(Math.abs(dailyRevenue - headline) < 1e-6, "daily " + dailyRevenue + " vs headline " + headline);
  assert.equal(sum(res.daily.map((d) => d.launchFeesUsd)), res.totals.launchFeesUsd);
});

test("unknown quotes are skipped instead of being priced with assumed 18 decimals", () => {
  const UNKNOWN = "0x00000000000000000000000000000000000000ee" as Address;
  const UNKNOWN_TOKEN = "0x4444444444444444444444444444444444444444" as Address;
  const state = baseState();
  // A token whose quote is not in state.quotes and whose on-chain quoteDecimals is unavailable.
  state.tokens.push({
    address: UNKNOWN_TOKEN,
    creator: CREATOR,
    feeRecipient: CREATOR,
    pool: "0x0505050505050505050505050505050505050505" as Address,
    quote: UNKNOWN,
    quoteDecimals: Number.NaN,
    tokenIsToken0: true,
    extraTaxBps: 0,
    createdAt: ONE_HOUR_AGO,
    dividendPool: null,
  });
  const events = baseEvents();
  events.feeRouted.push({
    kind: "quote",
    token: UNKNOWN_TOKEN,
    quote: UNKNOWN,
    feeRecipient: CREATOR,
    totalFee: 5_000_000n,
    creatorShare: 3_500_000n,
    treasuryShare: 500_000n,
    buybackShare: 1_000_000n,
    blockNumber: 79_799_700n,
    timestamp: ONE_HOUR_AGO,
    txHash: "0x00000000000000000000000000000000000000000000000000000000000000bb" as const,
    logIndex: 0,
  });
  events.swaps.push({
    pool: "0x0505050505050505050505050505050505050505" as Address,
    token: UNKNOWN_TOKEN,
    quote: UNKNOWN,
    quoteVolume: 1_000_000n,
    blockNumber: 79_799_701n,
    timestamp: ONE_HOUR_AGO,
    txHash: "0x00000000000000000000000000000000000000000000000000000000000000bc" as const,
    logIndex: 0,
  });
  const res = computeMetricsResponse({
    state,
    events,
    usdPricesByAddress: { [WOKB.toLowerCase()]: 50, [USDC.toLowerCase()]: 1, [UNKNOWN.toLowerCase()]: 1 },
    nowMs: NOW_MS,
  });
  assert.equal(res.totals.feesUsd, 160);
  assert.equal(res.totals.volumeUsd, 700);
  assert.equal(res.totals.trades, 2);
  assert.equal(res.byAsset.some((a) => a.address.toLowerCase() === UNKNOWN.toLowerCase()), false);
});
