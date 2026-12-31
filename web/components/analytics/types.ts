export interface MetricsTotals {
  volumeUsd: number | null;
  feesUsd: number | null;
  treasuryUsd: number | null;
  buybackUsd: number | null;
  creatorUsd: number | null;
  holderUsd: number | null;
  launchFeesUsd: number | null;
  launches: number;
  trades: number;
}

export interface DailyMetricPoint {
  date: string; // YYYY-MM-DD
  volumeUsd: number | null;
  feesUsd: number | null;
  treasuryUsd: number | null;
  buybackUsd: number | null;
  creatorUsd: number | null;
  holderUsd: number | null;
  launches: number;
  launchFeesUsd?: number | null;
}

export interface AssetMetricRow {
  symbol: string;
  address: string;
  fees: string;
  treasury: string;
  buybackReserve: string;
  feesUsd: number | null;
}

export interface RecentBuyback {
  txHash: string;
  timestamp: number | string;
  spent: string;
  spentSymbol: string;
  tokensBurned: string;
}

export interface BuybackMetrics {
  active: boolean;
  mainToken: string | null;
  reserveUsd: number | null;
  spentUsd: number | null;
  tokensBought: string;
  tokensBurned: string;
  percentSupplyBurned: number | null;
  circulatingSupply?: string | null;
  recent: RecentBuyback[];
}

export interface MetricsCoverage {
  complete: boolean;
  fromBlock: string;
  toBlock: string;
  deployBlock: string;
  latestBlock: string;
  scannedBlocks: number;
  totalBlocks: number;
  percentScanned: number;
  missingContracts: string[];
  unreadTokens: number;
  storage: "kv" | "file" | "memory" | "snapshot";
  note: string | null;
}

export interface FeeSplitConfig {
  feeBps: number;
  creatorBps: number;
  treasuryBps: number;
  buybackBps: number;
}

export interface MetricsResponse {
  updatedAt: string;
  totals: MetricsTotals;
  last24h: MetricsTotals;
  /** Sent to holders so far. Null when the answer does not say. */
  paidToHolders: { usd: number; complete: boolean } | null;
  daily: DailyMetricPoint[];
  byAsset: AssetMetricRow[];
  buyback: BuybackMetrics;
  split: FeeSplitConfig;
  coverage?: MetricsCoverage;
}

export type ChartRange = "7d" | "30d" | "90d" | "all";
export type ChartMetric = "revenue" | "volume" | "fees" | "launches";

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asInt(value: unknown): number {
  const n = asNullableNumber(value);
  return n === null ? 0 : Math.max(0, Math.trunc(n));
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function parseTotals(raw: unknown): MetricsTotals {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    volumeUsd: asNullableNumber(obj.volumeUsd),
    feesUsd: asNullableNumber(obj.feesUsd),
    treasuryUsd: asNullableNumber(obj.treasuryUsd),
    buybackUsd: asNullableNumber(obj.buybackUsd),
    creatorUsd: asNullableNumber(obj.creatorUsd),
    holderUsd: asNullableNumber(obj.holderUsd),
    launchFeesUsd: asNullableNumber(obj.launchFeesUsd),
    launches: asInt(obj.launches),
    trades: asInt(obj.trades),
  };
}

export function parseMetricsResponse(raw: unknown): MetricsResponse {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid metrics payload");
  }
  const obj = raw as Record<string, unknown>;
  const dailyRaw = Array.isArray(obj.daily) ? obj.daily : [];
  const byAssetRaw = Array.isArray(obj.byAsset) ? obj.byAsset : [];
  const buybackObj =
    obj.buyback && typeof obj.buyback === "object" ? (obj.buyback as Record<string, unknown>) : {};
  const recentRaw = Array.isArray(buybackObj.recent) ? buybackObj.recent : [];
  const splitObj =
    obj.split && typeof obj.split === "object" ? (obj.split as Record<string, unknown>) : {};

  const daily: DailyMetricPoint[] = dailyRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      date: asString(item.date),
      volumeUsd: asNullableNumber(item.volumeUsd),
      feesUsd: asNullableNumber(item.feesUsd),
      treasuryUsd: asNullableNumber(item.treasuryUsd),
      buybackUsd: asNullableNumber(item.buybackUsd),
      creatorUsd: asNullableNumber(item.creatorUsd),
      holderUsd: asNullableNumber(item.holderUsd),
      launches: asInt(item.launches),
      launchFeesUsd: asNullableNumber(item.launchFeesUsd),
    }))
    .filter((item) => item.date.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const byAsset: AssetMetricRow[] = byAssetRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      symbol: asString(item.symbol, "UNKNOWN"),
      address: asString(item.address),
      fees: asString(item.fees, "0"),
      treasury: asString(item.treasury, "0"),
      buybackReserve: asString(item.buybackReserve, "0"),
      feesUsd: asNullableNumber(item.feesUsd),
    }));

  const recent: RecentBuyback[] = recentRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      txHash: asString(item.txHash),
      timestamp:
        typeof item.timestamp === "number" || typeof item.timestamp === "string"
          ? item.timestamp
          : "",
      spent: asString(item.spent, "0"),
      spentSymbol: asString(item.spentSymbol, "OKB"),
      tokensBurned: asString(item.tokensBurned, "0"),
    }))
    .filter((item) => item.txHash.length > 0);

  return {
    updatedAt: asString(obj.updatedAt),
    totals: parseTotals(obj.totals),
    last24h: parseTotals(obj.last24h),
    paidToHolders: parsePaid(obj.paidToHolders),
    daily,
    byAsset,
    buyback: {
      active: Boolean(buybackObj.active),
      mainToken:
        typeof buybackObj.mainToken === "string" && buybackObj.mainToken.trim()
          ? buybackObj.mainToken.trim()
          : null,
      reserveUsd: asNullableNumber(buybackObj.reserveUsd),
      spentUsd: asNullableNumber(buybackObj.spentUsd),
      tokensBought: asString(buybackObj.tokensBought, "0"),
      tokensBurned: asString(buybackObj.tokensBurned, "0"),
      percentSupplyBurned: asNullableNumber(buybackObj.percentSupplyBurned),
      circulatingSupply:
        typeof buybackObj.circulatingSupply === "string" && buybackObj.circulatingSupply.trim()
          ? buybackObj.circulatingSupply.trim()
          : null,
      recent,
    },
    split: {
      feeBps: asInt(splitObj.feeBps) || 100,
      creatorBps: asInt(splitObj.creatorBps) || 7000,
      treasuryBps: asInt(splitObj.treasuryBps) || 1000,
      buybackBps: asInt(splitObj.buybackBps) || 2000,
    },
    coverage: parseCoverage(obj.coverage),
  };
}

function parsePaid(raw: unknown): MetricsResponse["paidToHolders"] {
  if (!raw || typeof raw !== "object") return null;
  const usd = asNullableNumber((raw as Record<string, unknown>).usd);
  return usd === null ? null : { usd, complete: (raw as Record<string, unknown>).complete === true };
}

function parseCoverage(raw: unknown): MetricsCoverage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  const storageRaw = asString(c.storage, "memory");
  const storage: MetricsCoverage["storage"] =
    storageRaw === "kv" || storageRaw === "file" || storageRaw === "snapshot" ? storageRaw : "memory";
  return {
    complete: Boolean(c.complete),
    fromBlock: asString(c.fromBlock, "0"),
    toBlock: asString(c.toBlock, "0"),
    deployBlock: asString(c.deployBlock, "0"),
    latestBlock: asString(c.latestBlock, "0"),
    scannedBlocks: asInt(c.scannedBlocks),
    totalBlocks: asInt(c.totalBlocks),
    percentScanned: asNullableNumber(c.percentScanned) ?? 0,
    missingContracts: Array.isArray(c.missingContracts) ? c.missingContracts.filter((name): name is string => typeof name === "string") : [],
    unreadTokens: asInt(c.unreadTokens),
    storage,
    note: typeof c.note === "string" && c.note.trim() ? c.note.trim() : null,
  };
}
