import { isAddress, type Address } from "viem";

export type Timeframe = "15m" | "1h" | "4h" | "1d";

export type PoolMarketStats = {
  pool: string;
  volume24hUsd: number;
  priceChange24hPct: number | null;
  txns24h: { buys: number; sells: number };
  priceUsd: number;
  source: "geckoterminal" | "onchain";
};

export type OhlcvCandle = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
};

export type MarketTrade = {
  txHash: `0x${string}`;
  kind: "buy" | "sell";
  trader: Address;
  tokenAmount: number;
  quoteAmount: number;
  quoteSymbol: string;
  volumeUsd: number;
  priceUsd: number;
  blockNumber: number;
  timestamp: number;
  source: "geckoterminal" | "onchain";
};

export type HolderLabel = "Pool" | "LP Locker" | "Creator" | "Fee Recipient" | "Burn" | null;

export type TokenHolder = {
  address: Address;
  balance: string;
  pct: number;
  label: HolderLabel;
};

export const ZERO_ADDR = "0x0000000000000000000000000000000000000000" as const;
export const DEAD_ADDRESS = "0x000000000000000000000000000000000000dEaD" as const;
export const DEFAULT_LP_LOCKER = "0xF843eB7764B600ed269A7268eAAf5148449ABa79" as const;

export function parseTimeframe(raw?: string | null): Timeframe {
  if (raw === "15m" || raw === "1h" || raw === "4h" || raw === "1d") return raw;
  return "1h";
}

export function timeframeSeconds(tf: Timeframe): number {
  switch (tf) {
    case "15m":
      return 900;
    case "1h":
      return 3600;
    case "4h":
      return 14400;
    case "1d":
      return 86400;
  }
}

function num(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseMultiPoolsResponse(json: unknown): Record<string, PoolMarketStats> {
  const out: Record<string, PoolMarketStats> = {};
  if (!json || typeof json !== "object") return out;
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return out;
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const attrs = (item as { attributes?: Record<string, unknown> }).attributes;
    if (!attrs || typeof attrs !== "object") continue;
    const rawAddress = typeof attrs.address === "string" ? attrs.address.toLowerCase() : "";
    if (!rawAddress) continue;
    const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
    const chgObj = attrs.price_change_percentage as Record<string, unknown> | undefined;
    const txObj = attrs.transactions as Record<string, Record<string, unknown>> | undefined;
    const h24Tx = txObj?.h24;
    out[rawAddress] = {
      pool: rawAddress,
      volume24hUsd: Math.max(0, num(volObj?.h24)),
      priceChange24hPct: nullableNum(chgObj?.h24),
      txns24h: {
        buys: Math.max(0, Math.trunc(num(h24Tx?.buys))),
        sells: Math.max(0, Math.trunc(num(h24Tx?.sells))),
      },
      priceUsd: Math.max(0, num(attrs.base_token_price_usd)),
      source: "geckoterminal",
    };
  }
  return out;
}

export function parseOhlcvResponse(json: unknown): OhlcvCandle[] {
  if (!json || typeof json !== "object") return [];
  const list = (json as { data?: { attributes?: { ohlcv_list?: unknown } } }).data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const candles: OhlcvCandle[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timestamp = Math.trunc(num(row[0]));
    const open = num(row[1]);
    const high = num(row[2]);
    const low = num(row[3]);
    const close = num(row[4]);
    const volumeUsd = Math.max(0, num(row[5]));
    if (timestamp <= 0 || open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
    candles.push({
      timestamp,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volumeUsd,
    });
  }
  return candles.sort((a, b) => a.timestamp - b.timestamp);
}

export function parseTradesResponse(
  json: unknown,
  tokenAddress: string,
  quoteSymbol: string,
): MarketTrade[] {
  if (!json || typeof json !== "object") return [];
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const target = tokenAddress.toLowerCase();
  const out: MarketTrade[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const attrs = (item as { attributes?: Record<string, unknown> }).attributes;
    if (!attrs || typeof attrs !== "object") continue;
    const txHash =
      typeof attrs.tx_hash === "string" && attrs.tx_hash.startsWith("0x")
        ? (attrs.tx_hash as `0x${string}`)
        : null;
    const trader =
      typeof attrs.tx_from_address === "string" && isAddress(attrs.tx_from_address)
        ? (attrs.tx_from_address as Address)
        : ZERO_ADDR;
    if (!txHash) continue;

    const fromAddr = typeof attrs.from_token_address === "string" ? attrs.from_token_address.toLowerCase() : "";
    const toAddr = typeof attrs.to_token_address === "string" ? attrs.to_token_address.toLowerCase() : "";
    const fromAmt = num(attrs.from_token_amount);
    const toAmt = num(attrs.to_token_amount);
    const fromPriceUsd = num(attrs.price_from_in_usd);
    const toPriceUsd = num(attrs.price_to_in_usd);

    let kind: "buy" | "sell" = attrs.kind === "sell" ? "sell" : "buy";
    let tokenAmount = 0;
    let quoteAmount = 0;
    let priceUsd = 0;

    if (fromAddr === target) {
      kind = "sell";
      tokenAmount = fromAmt;
      quoteAmount = toAmt;
      priceUsd = fromPriceUsd;
    } else if (toAddr === target) {
      kind = "buy";
      tokenAmount = toAmt;
      quoteAmount = fromAmt;
      priceUsd = toPriceUsd;
    } else {
      tokenAmount = kind === "buy" ? toAmt : fromAmt;
      quoteAmount = kind === "buy" ? fromAmt : toAmt;
      priceUsd = kind === "buy" ? toPriceUsd : fromPriceUsd;
    }

    const volumeUsd = Math.max(0, num(attrs.volume_in_usd));
    const tsMs = typeof attrs.block_timestamp === "string" ? Date.parse(attrs.block_timestamp) : NaN;
    const timestamp = Number.isFinite(tsMs) ? Math.floor(tsMs / 1000) : 0;
    const blockNumber = Math.max(0, Math.trunc(num(attrs.block_number)));

    out.push({
      txHash,
      kind,
      trader,
      tokenAmount: Math.max(0, tokenAmount),
      quoteAmount: Math.max(0, quoteAmount),
      quoteSymbol,
      volumeUsd,
      priceUsd: Math.max(0, priceUsd),
      blockNumber,
      timestamp,
      source: "geckoterminal",
    });
  }
  return out.sort((a, b) => (b.timestamp - a.timestamp) || (b.blockNumber - a.blockNumber));
}

export function mergeTrades(gtTrades: MarketTrade[], onchainTrades: MarketTrade[]): MarketTrade[] {
  const byKey = new Map<string, MarketTrade>();
  for (const item of gtTrades) {
    byKey.set(item.txHash.toLowerCase(), item);
  }
  for (const item of onchainTrades) {
    const key = item.txHash.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
    } else if (existing.timestamp === 0 && item.timestamp > 0) {
      byKey.set(key, { ...existing, timestamp: item.timestamp });
    }
  }
  return [...byKey.values()].sort((a, b) => (b.timestamp - a.timestamp) || (b.blockNumber - a.blockNumber));
}

export function candlesFromTrades(trades: MarketTrade[], timeframe: Timeframe): OhlcvCandle[] {
  const step = timeframeSeconds(timeframe);
  const valid = trades
    .filter((t) => t.timestamp > 0 && t.priceUsd > 0)
    .sort((a, b) => (a.timestamp - b.timestamp) || (a.blockNumber - b.blockNumber));
  if (valid.length === 0) return [];
  const buckets = new Map<number, OhlcvCandle>();
  for (const trade of valid) {
    const bucket = Math.floor(trade.timestamp / step) * step;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, {
        timestamp: bucket,
        open: trade.priceUsd,
        high: trade.priceUsd,
        low: trade.priceUsd,
        close: trade.priceUsd,
        volumeUsd: trade.volumeUsd,
      });
    } else {
      existing.high = Math.max(existing.high, trade.priceUsd);
      existing.low = Math.min(existing.low, trade.priceUsd);
      existing.close = trade.priceUsd;
      existing.volumeUsd += trade.volumeUsd;
    }
  }
  return [...buckets.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export function labelHolder(
  address: string,
  ctx: { pool: string; creator: string; feeRecipient?: string; lpLocker?: string },
): HolderLabel {
  const lower = address.toLowerCase();
  if (lower === ZERO_ADDR || lower === DEAD_ADDRESS.toLowerCase()) return "Burn";
  const locker = (ctx.lpLocker || DEFAULT_LP_LOCKER).toLowerCase();
  if (lower === locker) return "LP Locker";
  if (lower === ctx.pool.toLowerCase()) return "Pool";
  if (lower === ctx.creator.toLowerCase()) return "Creator";
  if (ctx.feeRecipient && lower === ctx.feeRecipient.toLowerCase()) return "Fee Recipient";
  return null;
}

export function computeTopHolders(
  balances: Array<{ address: Address; balance: bigint }>,
  totalSupply: bigint,
  ctx: { pool: string; creator: string; feeRecipient?: string; lpLocker?: string },
): { holders: TokenHolder[]; top10Pct: number } {
  const dedup = new Map<string, { address: Address; balance: bigint }>();
  for (const row of balances) {
    if (row.balance <= 0n) continue;
    const lower = row.address.toLowerCase();
    if (lower === ZERO_ADDR) continue;
    dedup.set(lower, row);
  }
  const sorted = [...dedup.values()].sort((a, b) => (a.balance === b.balance ? 0 : a.balance > b.balance ? -1 : 1));
  const supply = totalSupply > 0n ? totalSupply : sorted.reduce((s, r) => s + r.balance, 0n);
  const top25 = sorted.slice(0, 25).map((row) => {
    const bps = supply > 0n ? Number((row.balance * 10_000n) / supply) : 0;
    return {
      address: row.address,
      balance: row.balance.toString(),
      pct: Math.min(100, bps / 100),
      label: labelHolder(row.address, ctx),
    };
  });
  const top10Sum = sorted.slice(0, 10).reduce((s, r) => s + r.balance, 0n);
  const top10Bps = supply > 0n ? Number((top10Sum * 10_000n) / supply) : 0;
  return {
    holders: top25,
    top10Pct: Math.min(100, Math.round(top10Bps) / 100),
  };
}

export function usdVolumeToOkbWei(volumeUsd: number, okbUsd: number): bigint {
  if (!Number.isFinite(volumeUsd) || volumeUsd <= 0 || !Number.isFinite(okbUsd) || okbUsd <= 0) return 0n;
  const okbUnits = volumeUsd / okbUsd;
  if (!Number.isFinite(okbUnits) || okbUnits <= 0) return 0n;
  const scaled = Math.round(okbUnits * 1_000_000);
  if (scaled <= 0) return 0n;
  return BigInt(scaled) * 10n ** 12n;
}
