import { formatUnits } from "viem";
import { isHiddenExploreToken, ZERO_ADDRESS } from "../config.ts";
import type {
  AssetMetricsRow,
  BuybackMetrics,
  BuybackRecentItem,
  DailyMetricsRow,
  DecodedBuybackEvent,
  DecodedLaunchFeeEvent,
  MetricsComputeInput,
  MetricsCoverage,
  MetricsResponse,
  MetricsSummary,
  QuoteMeta,
} from "./types.ts";

export const MAIN_TOKEN_TOTAL_SUPPLY_WHOLE = 1_000_000_000; // 1B original supply

export function formatUnitsTrimmed(value: bigint, decimals: number): string {
  if (value === 0n) return "0";
  const raw = formatUnits(value, decimals);
  if (!raw.includes(".")) return raw;
  const trimmed = raw.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed || "0";
}

function roundUsd(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundPct(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

class UsdAccumulator {
  private sum = 0;
  private missingPrice = false;

  add(amount: bigint, decimals: number, priceUsd: number | undefined): void {
    if (amount <= 0n) return;
    if (typeof priceUsd !== "number" || !Number.isFinite(priceUsd) || priceUsd <= 0) {
      this.missingPrice = true;
      return;
    }
    const whole = Number(formatUnits(amount, decimals));
    if (!Number.isFinite(whole)) {
      this.missingPrice = true;
      return;
    }
    this.sum += whole * priceUsd;
  }

  value(): number | null {
    if (this.missingPrice) return null;
    return roundUsd(this.sum);
  }
}

type SummaryAccum = {
  volumeUsd: UsdAccumulator;
  feesUsd: UsdAccumulator;
  treasuryUsd: UsdAccumulator;
  buybackUsd: UsdAccumulator;
  creatorUsd: UsdAccumulator;
  holderUsd: UsdAccumulator;
  launchFeesUsd: UsdAccumulator;
  launches: number;
  trades: number;
};

function createSummaryAccum(): SummaryAccum {
  return {
    volumeUsd: new UsdAccumulator(),
    feesUsd: new UsdAccumulator(),
    treasuryUsd: new UsdAccumulator(),
    buybackUsd: new UsdAccumulator(),
    creatorUsd: new UsdAccumulator(),
    holderUsd: new UsdAccumulator(),
    launchFeesUsd: new UsdAccumulator(),
    launches: 0,
    trades: 0,
  };
}

function finalizeSummary(acc: SummaryAccum): MetricsSummary {
  return {
    volumeUsd: acc.volumeUsd.value(),
    feesUsd: acc.feesUsd.value(),
    treasuryUsd: acc.treasuryUsd.value(),
    buybackUsd: acc.buybackUsd.value(),
    creatorUsd: acc.creatorUsd.value(),
    holderUsd: acc.holderUsd.value(),
    launchFeesUsd: acc.launchFeesUsd.value(),
    launches: acc.launches,
    trades: acc.trades,
  };
}

type DailyAccum = {
  date: string;
  volumeUsd: UsdAccumulator;
  feesUsd: UsdAccumulator;
  treasuryUsd: UsdAccumulator;
  buybackUsd: UsdAccumulator;
  creatorUsd: UsdAccumulator;
  holderUsd: UsdAccumulator;
  launches: number;
};

function utcDateKey(timestampSec: number): string {
  return new Date(timestampSec * 1000).toISOString().slice(0, 10);
}

function launchFeeAt(timestampSec: number, updates: DecodedLaunchFeeEvent[], fallback: bigint): bigint {
  if (updates.length === 0) return fallback;
  let active = fallback;
  for (const update of updates) {
    if (update.timestamp <= timestampSec) {
      active = update.launchFeeOKB;
    } else {
      break;
    }
  }
  return active;
}

function deduplicateBuybackEvents(events: DecodedBuybackEvent[]): DecodedBuybackEvent[] {
  // FeeRouter.executeBuybackAndBurnQuote emits an inner BuybackAndBurn AND an outer
  // QuoteBuybackAndBurn in the same tx. Keep QuoteBuybackAndBurn for that tx so we
  // display the actual spent quote asset and never double-count.
  const quoteTxHashes = new Set<string>();
  for (const ev of events) {
    if (ev.kind === "quote") quoteTxHashes.add(ev.txHash.toLowerCase());
  }
  const filtered = events.filter((ev) => {
    if (ev.kind === "okb" && quoteTxHashes.has(ev.txHash.toLowerCase())) return false;
    return true;
  });
  return filtered.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    if (b.blockNumber !== a.blockNumber) return b.blockNumber > a.blockNumber ? 1 : -1;
    return b.logIndex - a.logIndex;
  });
}

function buildCoverage(
  deployBlock: bigint,
  latestBlock: bigint,
  scannedFromBlock: bigint,
  scannedToBlock: bigint,
  completeHistory: boolean,
  storage: "kv" | "file" | "memory",
): MetricsCoverage {
  const effectiveDeploy = deployBlock > 0n ? deployBlock : scannedFromBlock;
  const totalBlocksBig = latestBlock >= effectiveDeploy ? latestBlock - effectiveDeploy + 1n : 0n;
  const totalBlocks = Number(totalBlocksBig);

  let scannedBlocks = 0;
  if (completeHistory) {
    scannedBlocks = totalBlocks;
  } else if (scannedToBlock >= scannedFromBlock) {
    const clampedFrom = scannedFromBlock < effectiveDeploy ? effectiveDeploy : scannedFromBlock;
    const clampedTo = scannedToBlock > latestBlock ? latestBlock : scannedToBlock;
    if (clampedTo >= clampedFrom) {
      scannedBlocks = Number(clampedTo - clampedFrom + 1n);
    }
  }

  const percentScanned =
    totalBlocks <= 0
      ? 100
      : completeHistory
        ? 100
        : Math.min(99.9, Math.round((scannedBlocks / totalBlocks) * 1000) / 10);

  const fromStr = (completeHistory ? effectiveDeploy : scannedFromBlock).toString();
  const toStr = (completeHistory ? latestBlock : scannedToBlock).toString();

  const note = completeHistory
    ? null
    : `Partial history: scanned ${percentScanned}% of blocks (${fromStr}–${toStr} of ${effectiveDeploy.toString()}–${latestBlock.toString()}). Totals reflect the scanned range only and continue backfilling on refresh.`;

  return {
    complete: completeHistory,
    fromBlock: fromStr,
    toBlock: toStr,
    deployBlock: effectiveDeploy.toString(),
    latestBlock: latestBlock.toString(),
    scannedBlocks,
    totalBlocks,
    percentScanned,
    storage,
    note,
  };
}

export function computeMetricsResponse(input: MetricsComputeInput): MetricsResponse {
  const { state, events, usdPricesByAddress, nowMs, includeHiddenTokens = false } = input;
  const isExcludedToken = (addr: string) => !includeHiddenTokens && isHiddenExploreToken(addr);
  const wokbLower = state.wokb.toLowerCase();
  const cutoff24h = Math.floor(nowMs / 1000) - 86_400;

  // Build quote metadata lookup by lowercase address
  const quoteByAddr = new Map<string, QuoteMeta>();
  quoteByAddr.set(wokbLower, {
    address: state.wokb,
    symbol: "OKB",
    decimals: 18,
    isNativeOkb: true,
  });
  for (const q of state.quotes) {
    const key = q.address.toLowerCase();
    if (!quoteByAddr.has(key)) {
      quoteByAddr.set(key, q);
    }
  }

  const priceFor = (addr: string): number | undefined => {
    const key = addr.toLowerCase();
    if (key === ZERO_ADDRESS || key === wokbLower) {
      return usdPricesByAddress[wokbLower] ?? usdPricesByAddress["okb"];
    }
    return usdPricesByAddress[key];
  };

  const metaFor = (addr: string, fallbackDecimals = 18): QuoteMeta => {
    const key = addr.toLowerCase();
    if (key === ZERO_ADDRESS || key === wokbLower) {
      return quoteByAddr.get(wokbLower)!;
    }
    const existing = quoteByAddr.get(key);
    if (existing) return existing;
    return {
      address: addr as `0x${string}`,
      symbol: `${addr.slice(0, 6)}…${addr.slice(-4)}`,
      decimals: fallbackDecimals,
      isNativeOkb: false,
    };
  };

  // Filter out hidden pre-launch verification tokens (unless explicitly overridden for local reconciliation)
  const visibleTokens = state.tokens.filter((t) => !isExcludedToken(t.address));
  const dividendPoolByToken = new Map<string, string>();
  const tokenMetaByAddr = new Map<string, (typeof visibleTokens)[number]>();
  for (const t of visibleTokens) {
    const key = t.address.toLowerCase();
    tokenMetaByAddr.set(key, t);
    if (t.dividendPool && t.dividendPool.toLowerCase() !== ZERO_ADDRESS) {
      dividendPoolByToken.set(key, t.dividendPool.toLowerCase());
    }
  }
  for (const dp of state.dividendPools) {
    if (!isExcludedToken(dp.launchToken) && dp.pool.toLowerCase() !== ZERO_ADDRESS) {
      dividendPoolByToken.set(dp.launchToken.toLowerCase(), dp.pool.toLowerCase());
    }
  }

  const totals = createSummaryAccum();
  const last24h = createSummaryAccum();
  const dailyMap = new Map<string, DailyAccum>();

  const getDaily = (timestampSec: number): DailyAccum => {
    const date = utcDateKey(timestampSec);
    let row = dailyMap.get(date);
    if (!row) {
      row = {
        date,
        volumeUsd: new UsdAccumulator(),
        feesUsd: new UsdAccumulator(),
        treasuryUsd: new UsdAccumulator(),
        buybackUsd: new UsdAccumulator(),
        creatorUsd: new UsdAccumulator(),
        holderUsd: new UsdAccumulator(),
        launches: 0,
      };
      dailyMap.set(date, row);
    }
    return row;
  };

  // 1. Launches & launch fees (tracked separately in launchFeesUsd — NEVER added to treasuryUsd)
  const sortedFeeUpdates = [...events.launchFeeUpdates].sort((a, b) => a.timestamp - b.timestamp);
  const okbPrice = priceFor(wokbLower);
  for (const token of visibleTokens) {
    const fee = launchFeeAt(token.createdAt, sortedFeeUpdates, state.launchFeeOKB);
    totals.launches += 1;
    totals.launchFeesUsd.add(fee, 18, okbPrice);
    if (token.createdAt > 0) {
      getDaily(token.createdAt).launches += 1;
    }
    if (token.createdAt >= cutoff24h) {
      last24h.launches += 1;
      last24h.launchFeesUsd.add(fee, 18, okbPrice);
    }
  }

  // 2. FeeRouted / QuoteFeeRouted events (LP fees + TaxRouter extra tax)
  const assetTotals = new Map<string, { meta: QuoteMeta; fees: bigint; treasury: bigint; buybackReserve: bigint }>();
  const ensureAsset = (addr: string, fallbackDecimals = 18) => {
    const meta = metaFor(addr, fallbackDecimals);
    const key = meta.address.toLowerCase();
    let entry = assetTotals.get(key);
    if (!entry) {
      entry = { meta, fees: 0n, treasury: 0n, buybackReserve: 0n };
      assetTotals.set(key, entry);
    }
    return entry;
  };

  // Always seed OKB + any quote with a non-zero live buyback reserve
  ensureAsset(state.wokb, 18).buybackReserve = state.pendingBuybackOKB;
  for (const [quoteAddr, reserve] of Object.entries(state.pendingBuybackByQuote)) {
    const key = quoteAddr.toLowerCase();
    if (key === wokbLower) continue;
    if (reserve > 0n) {
      ensureAsset(quoteAddr, metaFor(quoteAddr).decimals).buybackReserve = reserve;
    }
  }

  const routedToDividendPool = new Map<string, bigint>();

  for (const ev of events.feeRouted) {
    if (isExcludedToken(ev.token)) continue;
    const tokenKey = ev.token.toLowerCase();
    const tokenInfo = tokenMetaByAddr.get(tokenKey);
    const quoteAddr = ev.kind === "okb" ? state.wokb : ev.quote;
    const meta = metaFor(quoteAddr, tokenInfo?.quoteDecimals ?? 18);
    const price = priceFor(meta.address);

    const isHolderDividend = dividendPoolByToken.get(tokenKey) === ev.feeRecipient.toLowerCase();

    // Asset table
    const assetEntry = ensureAsset(meta.address, meta.decimals);
    assetEntry.fees += ev.totalFee;
    assetEntry.treasury += ev.treasuryShare;

    // Totals (treasuryUsd strictly reflects trading-fee treasury share only)
    totals.feesUsd.add(ev.totalFee, meta.decimals, price);
    totals.treasuryUsd.add(ev.treasuryShare, meta.decimals, price);
    totals.buybackUsd.add(ev.buybackShare, meta.decimals, price);
    if (isHolderDividend) {
      totals.holderUsd.add(ev.creatorShare, meta.decimals, price);
      routedToDividendPool.set(tokenKey, (routedToDividendPool.get(tokenKey) ?? 0n) + ev.creatorShare);
    } else {
      totals.creatorUsd.add(ev.creatorShare, meta.decimals, price);
    }

    // Daily
    if (ev.timestamp > 0) {
      const day = getDaily(ev.timestamp);
      day.feesUsd.add(ev.totalFee, meta.decimals, price);
      day.treasuryUsd.add(ev.treasuryShare, meta.decimals, price);
      day.buybackUsd.add(ev.buybackShare, meta.decimals, price);
      if (isHolderDividend) {
        day.holderUsd.add(ev.creatorShare, meta.decimals, price);
      } else {
        day.creatorUsd.add(ev.creatorShare, meta.decimals, price);
      }
    }

    // Last 24h
    if (ev.timestamp >= cutoff24h) {
      last24h.feesUsd.add(ev.totalFee, meta.decimals, price);
      last24h.treasuryUsd.add(ev.treasuryShare, meta.decimals, price);
      last24h.buybackUsd.add(ev.buybackShare, meta.decimals, price);
      if (isHolderDividend) {
        last24h.holderUsd.add(ev.creatorShare, meta.decimals, price);
      } else {
        last24h.creatorUsd.add(ev.creatorShare, meta.decimals, price);
      }
    }
  }

  // Reconcile any direct transfers into active HolderDividendPools beyond FeeRouter logs
  for (const dp of state.dividendPools) {
    if (isExcludedToken(dp.launchToken)) continue;
    const tokenKey = dp.launchToken.toLowerCase();
    const routed = routedToDividendPool.get(tokenKey) ?? 0n;
    if (dp.totalReceived > routed) {
      const delta = dp.totalReceived - routed;
      const assetAddr = dp.rewardAsset.toLowerCase() === ZERO_ADDRESS ? state.wokb : dp.rewardAsset;
      const meta = metaFor(assetAddr, tokenMetaByAddr.get(tokenKey)?.quoteDecimals ?? 18);
      totals.holderUsd.add(delta, meta.decimals, priceFor(meta.address));
    }
  }

  // 3. Uniswap V3 Swap events on visible token pools (volume & trade count)
  for (const swap of events.swaps) {
    if (isExcludedToken(swap.token)) continue;
    const tokenInfo = tokenMetaByAddr.get(swap.token.toLowerCase());
    const meta = metaFor(swap.quote, tokenInfo?.quoteDecimals ?? 18);
    const price = priceFor(meta.address);

    totals.trades += 1;
    totals.volumeUsd.add(swap.quoteVolume, meta.decimals, price);

    if (swap.timestamp > 0) {
      getDaily(swap.timestamp).volumeUsd.add(swap.quoteVolume, meta.decimals, price);
    }

    if (swap.timestamp >= cutoff24h) {
      last24h.trades += 1;
      last24h.volumeUsd.add(swap.quoteVolume, meta.decimals, price);
    }
  }

  // 4. Daily series sorted ascending
  const daily: DailyMetricsRow[] = [...dailyMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      volumeUsd: d.volumeUsd.value(),
      feesUsd: d.feesUsd.value(),
      treasuryUsd: d.treasuryUsd.value(),
      buybackUsd: d.buybackUsd.value(),
      creatorUsd: d.creatorUsd.value(),
      holderUsd: d.holderUsd.value(),
      launches: d.launches,
    }));

  // 5. byAsset table
  const byAsset: AssetMetricsRow[] = [...assetTotals.values()]
    .map((entry) => {
      const feeUsdAcc = new UsdAccumulator();
      feeUsdAcc.add(entry.fees, entry.meta.decimals, priceFor(entry.meta.address));
      return {
        symbol: entry.meta.symbol,
        address: entry.meta.address,
        fees: formatUnitsTrimmed(entry.fees, entry.meta.decimals),
        treasury: formatUnitsTrimmed(entry.treasury, entry.meta.decimals),
        buybackReserve: formatUnitsTrimmed(entry.buybackReserve, entry.meta.decimals),
        feesUsd: feeUsdAcc.value(),
      };
    })
    .sort((a, b) => {
      const aUsd = a.feesUsd ?? -1;
      const bUsd = b.feesUsd ?? -1;
      if (bUsd !== aUsd) return bUsd - aUsd;
      if (a.symbol === "OKB" && b.symbol !== "OKB") return -1;
      if (b.symbol === "OKB" && a.symbol !== "OKB") return 1;
      return a.symbol.localeCompare(b.symbol);
    });

  // 6. Buyback metrics (dead-address burn: totalSupply stays 1B, dead address balance excluded from circulating)
  const reserveAcc = new UsdAccumulator();
  reserveAcc.add(state.pendingBuybackOKB, 18, okbPrice);
  for (const [quoteAddr, reserve] of Object.entries(state.pendingBuybackByQuote)) {
    if (quoteAddr.toLowerCase() === wokbLower) continue;
    if (reserve > 0n) {
      const meta = metaFor(quoteAddr);
      reserveAcc.add(reserve, meta.decimals, priceFor(meta.address));
    }
  }

  const buybackActive = Boolean(
    state.mainTokenLocked && state.mainToken && state.mainToken.toLowerCase() !== ZERO_ADDRESS,
  );

  let buyback: BuybackMetrics;
  if (!buybackActive) {
    buyback = {
      active: false,
      mainToken: null,
      reserveUsd: reserveAcc.value(),
      spentUsd: 0,
      tokensBought: "0",
      tokensBurned: "0",
      percentSupplyBurned: 0,
      circulatingSupply: null,
      recent: [],
    };
  } else {
    const spentAcc = new UsdAccumulator();
    spentAcc.add(state.totalOkbSpentOnBuybacks, 18, okbPrice);
    const burnedStr = formatUnitsTrimmed(state.totalMainTokenBurned, state.mainTokenDecimals);
    const burnedWhole = Number(formatUnits(state.totalMainTokenBurned, state.mainTokenDecimals));
    const percentSupplyBurned = Number.isFinite(burnedWhole)
      ? roundPct((burnedWhole / MAIN_TOKEN_TOTAL_SUPPLY_WHOLE) * 100)
      : null;

    const unitScale = 10n ** BigInt(state.mainTokenDecimals);
    const baseSupply =
      state.mainTokenTotalSupply !== undefined && state.mainTokenTotalSupply > 0n
        ? state.mainTokenTotalSupply
        : BigInt(MAIN_TOKEN_TOTAL_SUPPLY_WHOLE) * unitScale;
    const deadBal = state.mainTokenDeadBalance ?? state.totalMainTokenBurned;
    const circulatingWei = baseSupply > deadBal ? baseSupply - deadBal : 0n;
    const circulatingSupply = formatUnitsTrimmed(circulatingWei, state.mainTokenDecimals);

    const deduped = deduplicateBuybackEvents(events.buybacks).slice(0, 25);
    const recent: BuybackRecentItem[] = deduped.map((ev) => {
      const meta = metaFor(ev.kind === "okb" ? state.wokb : ev.quote);
      return {
        txHash: ev.txHash,
        timestamp: ev.timestamp,
        spent: formatUnitsTrimmed(ev.spent, meta.decimals),
        spentSymbol: meta.symbol,
        tokensBurned: formatUnitsTrimmed(ev.tokensBurned, state.mainTokenDecimals),
      };
    });

    buyback = {
      active: true,
      mainToken: state.mainToken,
      reserveUsd: reserveAcc.value(),
      spentUsd: spentAcc.value(),
      tokensBought: burnedStr,
      tokensBurned: burnedStr,
      percentSupplyBurned,
      circulatingSupply,
      recent,
    };
  }

  const coverage = buildCoverage(
    events.deployBlock ?? events.scannedFromBlock,
    state.latestBlock,
    events.scannedFromBlock,
    events.scannedToBlock,
    events.completeHistory,
    events.storageKind ?? "memory",
  );

  return {
    updatedAt: new Date(nowMs).toISOString(),
    totals: finalizeSummary(totals),
    last24h: finalizeSummary(last24h),
    daily,
    byAsset,
    buyback,
    split: {
      feeBps: state.feeBps,
      creatorBps: state.creatorBps,
      treasuryBps: state.treasuryBps,
      buybackBps: state.buybackBps,
    },
    coverage,
  };
}
