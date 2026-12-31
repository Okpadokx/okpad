import { formatUnits } from "viem";
import { isHiddenExploreToken, ZERO_ADDRESS } from "../config.ts";
import { quoteByAddress } from "../quotes.ts";
import type {
  AssetMetricsRow,
  BuybackMetrics,
  BuybackRecentItem,
  DailyMetricsRow,
  DecodedBuybackEvent,
  DecodedLaunchFeeEvent,
  MetricsComputeInput,
  MetricsCoverage,
  MetricsPart,
  MetricsResponse,
  MetricsSummary,
  ProofQuoteAmount,
  ProofReport,
  ProofTx,
  ProofVersion,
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

  add(amount: bigint | null, decimals: number, priceUsd: number | undefined): void {
    if (amount === null) {
      this.missingPrice = true;
      return;
    }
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
  launchFeesUsd: UsdAccumulator;
};

function utcDateKey(timestampSec: number): string {
  return new Date(timestampSec * 1000).toISOString().slice(0, 10);
}

// DirectLaunchFactory initializes launchFeeOKB to 0.01 ether.
const INITIAL_LAUNCH_FEE = 10n ** 16n;

function launchFeeAt(
  timestampSec: number,
  updates: DecodedLaunchFeeEvent[],
  currentFee: bigint,
  completeHistory: boolean,
): bigint | null {
  if (!completeHistory && updates.length === 0) return null;
  let active: bigint | null = completeHistory
    ? updates.length === 0 ? currentFee : INITIAL_LAUNCH_FEE
    : null;
  for (const update of updates) {
    // A launch and a fee update in the same second cannot be ordered by timestamp alone.
    if (update.timestamp === timestampSec) return null;
    if (update.timestamp < timestampSec) {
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

type ScanRange = { from: bigint; to: bigint; deploy: bigint; latest: bigint; total: number; scanned: number };

function scanRange({ state, events }: MetricsPart): ScanRange {
  const { scannedFromBlock, scannedToBlock, completeHistory } = events;
  const latest = state.latestBlock;
  const deployBlock = events.deployBlock ?? scannedFromBlock;
  const deploy = deployBlock > 0n ? deployBlock : scannedFromBlock;
  const total = latest >= deploy ? Number(latest - deploy + 1n) : 0;
  if (completeHistory) return { from: deploy, to: latest, deploy, latest, total, scanned: total };
  let scanned = 0;
  if (scannedToBlock >= scannedFromBlock) {
    const clampedFrom = scannedFromBlock < deploy ? deploy : scannedFromBlock;
    const clampedTo = scannedToBlock > latest ? latest : scannedToBlock;
    if (clampedTo >= clampedFrom) scanned = Number(clampedTo - clampedFrom + 1n);
  }
  return { from: scannedFromBlock, to: scannedToBlock, deploy, latest, total, scanned };
}

const lowest = (values: bigint[]) => values.reduce((a, b) => (b < a ? b : a));
const highest = (values: bigint[]) => values.reduce((a, b) => (b > a ? b : a));

/** Complete only when every set of contracts answered, every launch was read and every block was scanned. */
function buildCoverage(parts: readonly MetricsPart[], missingContracts: readonly string[]): MetricsCoverage {
  const ranges = parts.map(scanRange);
  const scannedAll = parts.every((part) => part.events.completeHistory);
  const unreadTokens = parts.reduce((sum, part) => sum + (part.state.unreadTokens ?? 0), 0);
  const totalBlocks = ranges.reduce((sum, range) => sum + range.total, 0);
  const scannedBlocks = ranges.reduce((sum, range) => sum + range.scanned, 0);
  const percentScanned = scannedAll || totalBlocks <= 0 ? 100 : Math.min(99.9, Math.round((scannedBlocks / totalBlocks) * 1000) / 10);
  const fromStr = lowest(ranges.map((range) => range.from)).toString();
  const toStr = lowest(ranges.map((range) => range.to)).toString();
  const deployStr = lowest(ranges.map((range) => range.deploy)).toString();
  const latestStr = highest(ranges.map((range) => range.latest)).toString();

  const notes = [
    missingContracts.length > 0 ? `Not included, because they could not be read: ${missingContracts.join(", ")}.` : "",
    unreadTokens > 0 ? `Not included, because their details could not be read: ${unreadTokens} launches.` : "",
    scannedAll ? "" : `Partial history: scanned ${percentScanned}% of blocks (${fromStr}–${toStr} of ${deployStr}–${latestStr}). Totals reflect the scanned range only and continue backfilling on refresh.`,
  ].filter(Boolean);

  return {
    complete: notes.length === 0,
    fromBlock: fromStr,
    toBlock: toStr,
    deployBlock: deployStr,
    latestBlock: latestStr,
    scannedBlocks,
    totalBlocks,
    percentScanned,
    missingContracts: [...missingContracts],
    unreadTokens,
    storage: parts[0]!.events.storageKind ?? "memory",
    note: notes.join(" ") || null,
  };
}


/**
 * Public buyback reserve per asset.
 *
 * The FeeRouter keeps one reserve per asset (pendingBuybackOKB / pendingBuybackQuote) shared by
 * every token, including internal verification tokens that the public site hides. While the main
 * token is not locked no buyback or quote conversion can run, so each reserve equals the sum of
 * buyback shares routed since deployment and the hidden tokens' shares can be subtracted exactly.
 * Once buybacks are active, spends and quote conversions mix the reserves, so each asset's reserve
 * is scaled by the visible share of all buyback allocations (valued in USD when prices exist).
 * If the fee history is incomplete and no visible token exists, the reserve can only come from
 * hidden tokens, so it is reported as zero.
 */
function computePublicBuybackReserves(args: {
  state: MetricsComputeInput["state"];
  feeRouted: MetricsComputeInput["events"]["feeRouted"];
  completeHistory: boolean;
  includeHiddenTokens: boolean;
  wokbLower: string;
  priceFor: (addr: string) => number | undefined;
  decimalsFor: (addr: string) => number;
}): Map<string, bigint> {
  const { state, feeRouted, completeHistory, includeHiddenTokens, wokbLower, priceFor, decimalsFor } = args;
  const out = new Map<string, bigint>();
  out.set(wokbLower, state.pendingBuybackOKB);
  for (const [quoteAddr, reserve] of Object.entries(state.pendingBuybackByQuote)) {
    const key = quoteAddr.toLowerCase();
    if (key === wokbLower) continue;
    out.set(key, reserve);
  }
  if (includeHiddenTokens) return out;

  const hidden = new Set(
    state.tokens.filter((t) => isHiddenExploreToken(t.address)).map((t) => t.address.toLowerCase()),
  );
  const visibleLaunches = state.tokens.filter((t) => !isHiddenExploreToken(t.address)).length;
  if (hidden.size === 0) return out;

  if (!completeHistory && visibleLaunches === 0) {
    for (const key of out.keys()) out.set(key, 0n);
    return out;
  }

  const locked = Boolean(state.mainTokenLocked && state.mainToken && state.mainToken.toLowerCase() !== ZERO_ADDRESS);
  if (!locked) {
    for (const ev of feeRouted) {
      if (!hidden.has(ev.token.toLowerCase())) continue;
      const key = ev.kind === "okb" ? wokbLower : ev.quote.toLowerCase();
      const assetKey = key === wokbLower ? wokbLower : key;
      const current = out.get(assetKey) ?? 0n;
      out.set(assetKey, current > ev.buybackShare ? current - ev.buybackShare : 0n);
    }
    return out;
  }

  // Active buybacks: scale by visible / total buyback allocation, valued in USD so assets
  // with different decimals and prices combine correctly. Falls back to raw OKB-equivalent
  // units only when every asset involved is OKB.
  let visible = 0;
  let total = 0;
  let priceMissing = false;
  let nonOkb = false;
  for (const ev of feeRouted) {
    const key = ev.kind === "okb" ? wokbLower : ev.quote.toLowerCase();
    if (key !== wokbLower) nonOkb = true;
    const price = priceFor(key);
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      priceMissing = true;
      continue;
    }
    const usd = Number(formatUnits(ev.buybackShare, decimalsFor(key))) * price;
    total += usd;
    if (!hidden.has(ev.token.toLowerCase())) visible += usd;
  }
  if (priceMissing) {
    if (nonOkb) return out; // cannot weigh assets; leave the on-chain reserve unchanged
    visible = 0;
    total = 0;
    for (const ev of feeRouted) {
      total += Number(ev.buybackShare);
      if (!hidden.has(ev.token.toLowerCase())) visible += Number(ev.buybackShare);
    }
  }
  if (total <= 0) {
    if (visibleLaunches === 0) for (const key of out.keys()) out.set(key, 0n);
    return out;
  }
  const ratio = Math.max(0, Math.min(1, visible / total));
  const scale = BigInt(Math.round(ratio * 1e12));
  for (const [key, reserve] of out) {
    out.set(key, (reserve * scale) / 1_000_000_000_000n);
  }
  return out;
}

export function computeMetricsResponse(input: MetricsComputeInput): MetricsResponse {
  const { state, usdPricesByAddress, nowMs, includeHiddenTokens = false } = input;
  const parts: MetricsPart[] = [{ state, events: input.events, suite: input.suite }, ...(input.others ?? [])];
  const states = parts.map((part) => part.state);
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
  for (const q of states.flatMap((s) => s.quotes)) {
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

  /**
   * Quote metadata, or null when the quote is unknown. Unknown quotes are skipped rather than
   * priced with assumed 18 decimals, which would misprice 6- or 8-decimal assets.
   */
  const metaFor = (
    addr: string,
    tokenInfo?: { quote: string; quoteDecimals: number },
  ): QuoteMeta | null => {
    const key = addr.toLowerCase();
    if (key === ZERO_ADDRESS || key === wokbLower) {
      return quoteByAddr.get(wokbLower)!;
    }
    const existing = quoteByAddr.get(key);
    if (existing) return existing;
    if (
      tokenInfo &&
      tokenInfo.quote.toLowerCase() === key &&
      Number.isInteger(tokenInfo.quoteDecimals) &&
      tokenInfo.quoteDecimals >= 0
    ) {
      // Decimals recorded on-chain for this token's own quote.
      return {
        address: addr as `0x${string}`,
        symbol: `${addr.slice(0, 6)}…${addr.slice(-4)}`,
        decimals: tokenInfo.quoteDecimals,
        isNativeOkb: false,
      };
    }
    return null;
  };

  // Filter out hidden pre-launch verification tokens (unless explicitly overridden for local reconciliation)
  const visibleTokens = states.flatMap((s) => s.tokens).filter((t) => !isExcludedToken(t.address));
  const dividendPoolByToken = new Map<string, string>();
  const tokenMetaByAddr = new Map<string, (typeof visibleTokens)[number]>();
  for (const t of visibleTokens) {
    const key = t.address.toLowerCase();
    tokenMetaByAddr.set(key, t);
    if (t.dividendPool && t.dividendPool.toLowerCase() !== ZERO_ADDRESS) {
      dividendPoolByToken.set(key, t.dividendPool.toLowerCase());
    }
  }
  const dividendPools = states.flatMap((s) => s.dividendPools);
  for (const dp of dividendPools) {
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
        launchFeesUsd: new UsdAccumulator(),
        launches: 0,
      };
      dailyMap.set(date, row);
    }
    return row;
  };

  const getDailyDate = (date: string): DailyAccum => {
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
        launchFeesUsd: new UsdAccumulator(),
        launches: 0,
      };
      dailyMap.set(date, row);
    }
    return row;
  };

  // 1. Launches & launch fees (tracked separately in launchFeesUsd — NEVER added to treasuryUsd)
  // Each factory has its own launch fee.
  const okbPrice = priceFor(wokbLower);
  const launchFees = parts.flatMap((part) => {
    const updates = [...part.events.launchFeeUpdates].sort((a, b) =>
      a.timestamp - b.timestamp || (a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : 0));
    return part.state.tokens
      .filter((token) => !isExcludedToken(token.address))
      .map((token) => ({ token, fee: launchFeeAt(token.createdAt, updates, part.state.launchFeeOKB, part.events.completeHistory) }));
  });
  for (const { token, fee } of launchFees) {
    totals.launches += 1;
    totals.launchFeesUsd.add(fee, 18, okbPrice);
    if (token.createdAt > 0) {
      const day = getDaily(token.createdAt);
      day.launches += 1;
      day.launchFeesUsd.add(fee, 18, okbPrice);
    }
    if (token.createdAt >= cutoff24h) {
      last24h.launches += 1;
      last24h.launchFeesUsd.add(fee, 18, okbPrice);
    }
  }

  // 2. FeeRouted / QuoteFeeRouted events (LP fees + TaxRouter extra tax)
  const assetTotals = new Map<string, { meta: QuoteMeta; fees: bigint; treasury: bigint; buybackReserve: bigint }>();
  const ensureAsset = (addr: string) => {
    const meta = metaFor(addr);
    if (!meta) return null;
    const key = meta.address.toLowerCase();
    let entry = assetTotals.get(key);
    if (!entry) {
      entry = { meta, fees: 0n, treasury: 0n, buybackReserve: 0n };
      assetTotals.set(key, entry);
    }
    return entry;
  };

  // Buyback reserves are filled after fee events are attributed (hidden verification tokens
  // contribute to the on-chain reserve but are excluded from the public view).
  const publicReserveByAsset = new Map<string, bigint>();
  // Each FeeRouter holds its own reserve.
  for (const part of parts) {
    const reserves = computePublicBuybackReserves({
      state: part.state,
      feeRouted: part.events.feeRouted,
      completeHistory: part.events.completeHistory,
      includeHiddenTokens,
      wokbLower,
      priceFor,
      decimalsFor: (addr) => metaFor(addr)?.decimals ?? 18,
    });
    for (const [asset, reserve] of reserves) publicReserveByAsset.set(asset, (publicReserveByAsset.get(asset) ?? 0n) + reserve);
  }
  const okbAsset = ensureAsset(state.wokb);
  if (okbAsset) okbAsset.buybackReserve = publicReserveByAsset.get(wokbLower) ?? 0n;
  for (const [quoteAddr, reserve] of publicReserveByAsset) {
    if (quoteAddr === wokbLower) continue;
    if (reserve > 0n) {
      const entry = ensureAsset(quoteAddr);
      if (entry) entry.buybackReserve = reserve;
    }
  }

  const routedToDividendPool = new Map<string, bigint>();

  for (const ev of parts.flatMap((part) => part.events.feeRouted)) {
    if (isExcludedToken(ev.token)) continue;
    const tokenKey = ev.token.toLowerCase();
    const tokenInfo = tokenMetaByAddr.get(tokenKey);
    const quoteAddr = ev.kind === "okb" ? state.wokb : ev.quote;
    const meta = metaFor(quoteAddr, tokenInfo);
    if (!meta) continue; // unknown quote: skip rather than assume decimals
    const price = priceFor(meta.address);

    const isHolderDividend = dividendPoolByToken.get(tokenKey) === ev.feeRecipient.toLowerCase();

    // Asset table
    const assetEntry = ensureAsset(meta.address);
    if (assetEntry) {
      assetEntry.fees += ev.totalFee;
      assetEntry.treasury += ev.treasuryShare;
    }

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
  for (const dp of dividendPools) {
    if (isExcludedToken(dp.launchToken)) continue;
    const tokenKey = dp.launchToken.toLowerCase();
    const routed = routedToDividendPool.get(tokenKey) ?? 0n;
    if (dp.totalReceived > routed) {
      const delta = dp.totalReceived - routed;
      const assetAddr = dp.rewardAsset.toLowerCase() === ZERO_ADDRESS ? state.wokb : dp.rewardAsset;
      const meta = metaFor(assetAddr, tokenMetaByAddr.get(tokenKey));
      if (!meta) continue;
      totals.holderUsd.add(delta, meta.decimals, priceFor(meta.address));
    }
  }

  // 3. Uniswap V3 Swap events on visible token pools (volume & trade count)
  for (const rollup of parts.flatMap((part) => part.events.swapRollups ?? [])) {
    if (isExcludedToken(rollup.token)) continue;
    const tokenInfo = tokenMetaByAddr.get(rollup.token.toLowerCase());
    const meta = metaFor(rollup.quote, tokenInfo);
    if (!meta) continue;
    const price = priceFor(meta.address);
    totals.trades += rollup.trades;
    totals.volumeUsd.add(rollup.quoteVolume, meta.decimals, price);
    if (rollup.trades > 0) {
      getDailyDate(rollup.date).volumeUsd.add(rollup.quoteVolume, meta.decimals, price);
    }
  }
  for (const swap of parts.flatMap((part) => part.events.swaps)) {
    if (isExcludedToken(swap.token)) continue;
    const tokenInfo = tokenMetaByAddr.get(swap.token.toLowerCase());
    const meta = metaFor(swap.quote, tokenInfo);
    if (!meta) continue;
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
      launchFeesUsd: d.launchFeesUsd.value(),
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

  // 6. Buyback metrics (burn: dead-address balance excluded from circulating; burned counter is on-chain)
  const reserveAcc = new UsdAccumulator();
  for (const [assetAddr, reserve] of publicReserveByAsset) {
    if (reserve <= 0n) continue;
    const meta = metaFor(assetAddr);
    if (!meta) continue;
    reserveAcc.add(reserve, meta.decimals, priceFor(meta.address));
  }

  const buys = (part: MetricsPart) =>
    Boolean(part.state.mainTokenLocked && part.state.mainToken && part.state.mainToken.toLowerCase() !== ZERO_ADDRESS);
  const buyer = parts.find(buys);

  let buyback: BuybackMetrics;
  if (!buyer) {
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
    const main = buyer.state;
    // Several FeeRouters can burn the same token. Another token's burns are a different amount and stay out.
    const sameToken = parts.filter((part) => buys(part) && part.state.mainToken.toLowerCase() === main.mainToken.toLowerCase());
    const totalBurned = sameToken.reduce((sum, part) => sum + part.state.totalMainTokenBurned, 0n);
    const spentAcc = new UsdAccumulator();
    spentAcc.add(sameToken.reduce((sum, part) => sum + part.state.totalOkbSpentOnBuybacks, 0n), 18, okbPrice);
    const burnedStr = formatUnitsTrimmed(totalBurned, main.mainTokenDecimals);
    const burnedWhole = Number(formatUnits(totalBurned, main.mainTokenDecimals));
    const percentSupplyBurned = Number.isFinite(burnedWhole)
      ? roundPct((burnedWhole / MAIN_TOKEN_TOTAL_SUPPLY_WHOLE) * 100)
      : null;

    const unitScale = 10n ** BigInt(main.mainTokenDecimals);
    const baseSupply =
      main.mainTokenTotalSupply !== undefined && main.mainTokenTotalSupply > 0n
        ? main.mainTokenTotalSupply
        : BigInt(MAIN_TOKEN_TOTAL_SUPPLY_WHOLE) * unitScale;
    const deadBal = main.mainTokenDeadBalance ?? totalBurned;
    const circulatingWei = baseSupply > deadBal ? baseSupply - deadBal : 0n;
    const circulatingSupply = formatUnitsTrimmed(circulatingWei, main.mainTokenDecimals);

    const deduped = deduplicateBuybackEvents(sameToken.flatMap((part) => part.events.buybacks)).slice(0, 25);
    const recent: BuybackRecentItem[] = deduped.flatMap((ev) => {
      const meta = metaFor(ev.kind === "okb" ? state.wokb : ev.quote);
      if (!meta) return [];
      return [{
        txHash: ev.txHash,
        timestamp: ev.timestamp,
        spent: formatUnitsTrimmed(ev.spent, meta.decimals),
        spentSymbol: meta.symbol,
        tokensBurned: formatUnitsTrimmed(ev.tokensBurned, main.mainTokenDecimals),
      }];
    });

    buyback = {
      active: true,
      mainToken: main.mainToken,
      reserveUsd: reserveAcc.value(),
      spentUsd: spentAcc.value(),
      tokensBought: burnedStr,
      tokensBurned: burnedStr,
      percentSupplyBurned,
      circulatingSupply,
      recent,
    };
  }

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
    coverage: buildCoverage(parts, input.missingContracts ?? []),
    proof: buildProof(parts, isExcludedToken, dividendPoolByToken),
  };
}

function proofVersionName(part: MetricsPart): string {
  if (!part.suite) return "Contracts";
  return part.suite.legacy ? part.suite.label : "V1.6";
}

function addQuote(
  map: Map<string, { symbol: string; address: string; raw: bigint; decimals: number }>,
  symbol: string,
  address: string,
  amount: bigint,
  decimals: number,
) {
  if (amount <= 0n) return;
  const key = address.toLowerCase();
  const prev = map.get(key);
  map.set(key, { symbol, address, raw: (prev?.raw ?? 0n) + amount, decimals });
}

function quoteRows(map: Map<string, { symbol: string; address: string; raw: bigint; decimals: number }>): ProofQuoteAmount[] {
  return [...map.values()].map((row) => ({
    symbol: row.symbol,
    address: row.address,
    amount: formatUnitsTrimmed(row.raw, row.decimals),
  }));
}

/** Figures for /proof, taken from the same contract reads and logs as the rest of the metrics response. */
export function buildProof(
  parts: readonly MetricsPart[],
  isExcludedToken: (token: string) => boolean,
  dividendPoolByToken: Map<string, string>,
): ProofReport {
  const versions: ProofVersion[] = parts.map((part) => {
    const wokb = part.state.wokb.toLowerCase();
    let treasuryOkb = 0n;
    let creatorOkb = 0n;
    const treasuryQuote = new Map<string, { symbol: string; address: string; raw: bigint; decimals: number }>();
    const creatorQuote = new Map<string, { symbol: string; address: string; raw: bigint; decimals: number }>();

    for (const ev of part.events.feeRouted) {
      if (isExcludedToken(ev.token)) continue;
      const holder = dividendPoolByToken.get(ev.token.toLowerCase()) === ev.feeRecipient.toLowerCase();
      if (ev.kind === "okb") {
        treasuryOkb += ev.treasuryShare;
        if (!holder) creatorOkb += ev.creatorShare;
      } else {
        const quote = quoteByAddress(ev.quote);
        if (!quote) continue;
        addQuote(treasuryQuote, quote.symbol, quote.address, ev.treasuryShare, quote.decimals);
        if (!holder) addQuote(creatorQuote, quote.symbol, quote.address, ev.creatorShare, quote.decimals);
      }
    }

    const burns: ProofTx[] = [];
    for (const ev of part.events.buybacks) {
      burns.push({
        txHash: ev.txHash,
        amount: formatUnitsTrimmed(ev.tokensBurned, part.state.mainTokenDecimals || 18),
        blockNumber: ev.blockNumber.toString(),
      });
    }

    let holderPayoutOkb = 0n;
    const holderPayouts: ProofTx[] = [];
    for (const ev of part.events.dividendEvents) {
      if (ev.kind !== "claimed" || isExcludedToken(ev.launchToken)) continue;
      const asset = ev.rewardAsset.toLowerCase();
      if (asset !== wokb && asset !== ZERO_ADDRESS) continue;
      holderPayoutOkb += ev.amount;
      holderPayouts.push({
        txHash: ev.txHash,
        amount: formatUnitsTrimmed(ev.amount, 18),
        blockNumber: ev.blockNumber.toString(),
      });
    }

    const main = part.state.mainToken;
    return {
      version: proofVersionName(part),
      factory: part.suite?.factory ?? "",
      feeRouter: part.suite?.feeRouter ?? "",
      buybackOkb: formatUnitsTrimmed(part.state.totalOkbSpentOnBuybacks, 18),
      tokensBurned: formatUnitsTrimmed(part.state.totalMainTokenBurned, part.state.mainTokenDecimals || 18),
      mainToken: main && main.toLowerCase() !== ZERO_ADDRESS ? main : null,
      mainTokenDecimals: part.state.mainTokenDecimals || 18,
      burns,
      holderPayoutOkb: formatUnitsTrimmed(holderPayoutOkb, 18),
      holderPayouts,
      treasuryOkb: formatUnitsTrimmed(part.state.totalTreasuryFeesAccrued ?? treasuryOkb, 18),
      creatorOkb: formatUnitsTrimmed(part.state.totalCreatorFeesAccrued ?? creatorOkb, 18),
      treasuryQuote: quoteRows(treasuryQuote),
      creatorQuote: quoteRows(creatorQuote),
    };
  });
  return { versions };
}
