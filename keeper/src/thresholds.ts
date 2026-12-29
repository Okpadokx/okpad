/**
 * Per-quote thresholds for round closing and holder payouts.
 *
 * thresholds.json lists, for each of the 29 allowed quote assets, the amount
 * (in the quote's smallest unit) worth about $1.50 (round close) and about
 * $0.15 (holder payout), from a price snapshot. Values can be overridden:
 *   - KEEPER_THRESHOLDS_PATH: another JSON file with the same shape
 *   - KEEPER_ROUND_CLOSE_THRESHOLD / KEEPER_MIN_PAYOUT: "native:123,0xQuote:456"
 *   - KEEPER_THRESHOLD_SCALE_BPS: scale all table values (e.g. 20000 = 2x)
 * For a quote missing from the table, the fallback is the decimals-based default.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, type Address } from "viem";
import { WOKB, type KeeperConfig } from "./config.js";
import { erc20Abi } from "./abis.js";
import { readContract } from "./chain.js";
import type { RpcClient } from "./rpc.js";

export interface QuoteThreshold {
  symbol: string;
  address: Address;
  decimals: number;
  usdPrice: number | null;
  roundCloseThreshold: string;
  holderPayoutThreshold: string;
}

export interface ThresholdTable {
  quotes: QuoteThreshold[];
  byAddress: Map<string, QuoteThreshold>;
}

export function defaultThresholdsPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/ -> keeper/, src/ -> keeper/
  return resolve(here, "..", "..", "thresholds.json") === "" ? "" : (existsSync(resolve(here, "..", "thresholds.json")) ? resolve(here, "..", "thresholds.json") : resolve(here, "..", "..", "thresholds.json"));
}

export function loadThresholds(path?: string): ThresholdTable {
  const p = path ?? defaultThresholdsPath();
  if (!existsSync(p)) return { quotes: [], byAddress: new Map() };
  const parsed = JSON.parse(readFileSync(p, "utf8")) as { quotes: QuoteThreshold[] };
  const byAddress = new Map<string, QuoteThreshold>();
  for (const q of parsed.quotes) byAddress.set(getAddress(q.address).toLowerCase(), q);
  return { quotes: parsed.quotes, byAddress };
}

export function thresholdFor(
  table: ThresholdTable,
  quote: Address,
  kind: "roundClose" | "holderPayout",
  config: Pick<KeeperConfig, "roundCloseOverrides" | "minPayout" | "thresholdScaleBps" | "defaultMinPayout">,
): bigint {
  const key = quote.toLowerCase();
  const isNative = key === WOKB.toLowerCase();
  const overrides = kind === "roundClose" ? config.roundCloseOverrides : config.minPayout;
  const o = overrides[key] ?? (isNative ? overrides.native : undefined);
  if (o !== undefined) return o;
  const row = table.byAddress.get(key);
  if (row) {
    const v = BigInt(kind === "roundClose" ? row.roundCloseThreshold : row.holderPayoutThreshold);
    return (v * config.thresholdScaleBps) / 10_000n;
  }
  if (kind === "holderPayout" && config.defaultMinPayout > 0n) return config.defaultMinPayout;
  // Unknown quote: no USD price. Use 0 so the keeper does not block on a missing row,
  // except holder payouts keep a tiny dust floor of 1 unit.
  return kind === "roundClose" ? 0n : 1n;
}

export async function quoteDecimals(rpc: RpcClient, quote: Address): Promise<number> {
  if (quote.toLowerCase() === WOKB.toLowerCase()) return 18;
  return Number(await readContract<number>(rpc, quote, erc20Abi, "decimals"));
}
