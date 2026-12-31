/**
 * Per-quote thresholds for round closing and holder payouts.
 *
 * thresholds.json lists, for each of the 29 allowed quote assets, the amount
 * (in the quote's smallest unit) worth about $1.50 (round close) and about
 * $0.15 (holder payout), from a price snapshot. When live price refresh is
 * enabled (default), the keeper refreshes the active quote's USD price on-chain
 * via X Layer QuoterV2 using the quote's configured route, and falls back
 * silently to the static thresholds.json row on any RPC or quoter error.
 *
 * Values can be overridden:
 *   - KEEPER_THRESHOLDS_PATH: another JSON file with the same shape
 *   - KEEPER_ROUND_CLOSE_THRESHOLD / KEEPER_MIN_PAYOUT: "native:123,0xQuote:456"
 *   - KEEPER_THRESHOLD_SCALE_BPS: scale all table values (e.g. 20000 = 2x)
 *   - KEEPER_LIVE_PRICES=false: disable live QuoterV2 refresh
 *
 * An OKPad coin that other coins are paired with has no row in thresholds.json. Its row is made from the chain: the
 * owner set its first starting market cap to about $3,000, which gives a price nobody else can move, and its own pool
 * gives today's price. See pairCoinRow.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, parseAbi, type Address } from "viem";
import { DEFAULT_QUOTER_V2, WOKB, type KeeperConfig } from "./config.js";
import { erc20Abi, factoryAbi } from "./abis.js";
import { readContract } from "./chain.js";
import type { RpcClient } from "./rpc.js";

export const DEFAULT_ROUND_CLOSE_USD = 1.5;
export const DEFAULT_HOLDER_PAYOUT_USD = 0.15;
/** Max allowed ratio between live QuoterV2 price and static snapshot (3x up or down). */
export const LIVE_PRICE_MAX_DEVIATION_FACTOR = 3;

/** What preset 0 of every quote is worth when it is set (scripts/v16/pair-coin.mjs). */
export const PRESET_USD = 3_000;
/** A pair coin can really move this far from its listing price. Beyond that its pool is not believed. */
export const PAIR_COIN_MAX_DEVIATION_FACTOR = 100;

export type PriceSourceKind = "live" | "static-stable" | "static-fallback" | "static-clamped" | "static-disabled";

export interface LivePriceEntry {
  row: QuoteThreshold | null;
  source: PriceSourceKind;
  liveUsd?: number;
  staticUsd?: number | null;
}

const STABLE_TOKENS: Record<string, { address: Address; decimals: number }> = {
  USDC: { address: "0xB6CEceAB302E2E4948951eE7843FC24E92933061", decimals: 6 },
  USDG: { address: "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8", decimals: 6 },
  USDT0: { address: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", decimals: 6 },
};

export const quoterV2Abi = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export interface QuoteThreshold {
  symbol: string;
  address: Address;
  decimals: number;
  usdPrice: number | null;
  priceRoute?: string;
  roundCloseThreshold: string;
  holderPayoutThreshold: string;
}

export interface ThresholdTable {
  roundCloseUsd: number;
  holderPayoutUsd: number;
  quotes: QuoteThreshold[];
  byAddress: Map<string, QuoteThreshold>;
}

export function defaultThresholdsPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return existsSync(resolve(here, "..", "thresholds.json"))
    ? resolve(here, "..", "thresholds.json")
    : resolve(here, "..", "..", "thresholds.json");
}

export function loadThresholds(path?: string): ThresholdTable {
  const p = path ?? defaultThresholdsPath();
  if (!existsSync(p)) {
    return {
      roundCloseUsd: DEFAULT_ROUND_CLOSE_USD,
      holderPayoutUsd: DEFAULT_HOLDER_PAYOUT_USD,
      quotes: [],
      byAddress: new Map(),
    };
  }
  const parsed = JSON.parse(readFileSync(p, "utf8")) as {
    roundCloseUsd?: number;
    holderPayoutUsd?: number;
    quotes: QuoteThreshold[];
  };
  const byAddress = new Map<string, QuoteThreshold>();
  for (const q of parsed.quotes) byAddress.set(getAddress(q.address).toLowerCase(), q);
  return {
    roundCloseUsd: parsed.roundCloseUsd ?? DEFAULT_ROUND_CLOSE_USD,
    holderPayoutUsd: parsed.holderPayoutUsd ?? DEFAULT_HOLDER_PAYOUT_USD,
    quotes: parsed.quotes,
    byAddress,
  };
}

/** Parse routes like "OKB/USDC fee 500" or "wMSTRx/USDG fee 3000". Returns null for stablecoins. */
export function parsePriceRoute(route: string | undefined): { stableAddress: Address; stableDecimals: number; fee: number } | null {
  if (!route || /stablecoin/i.test(route)) return null;
  const m = route.match(/\/([A-Za-z0-9]+)\s+fee\s+(\d+)/);
  if (!m) return null;
  const stable = STABLE_TOKENS[m[1]!.toUpperCase()];
  const fee = Number(m[2]);
  if (!stable || !Number.isInteger(fee) || fee <= 0) return null;
  return { stableAddress: stable.address, stableDecimals: stable.decimals, fee };
}

/** Split a positive finite number's decimal text into an integer and a power of ten. */
function decimalParts(value: number): { digits: bigint; exponent: number } {
  const [mantissa = "", exponent = "0"] = value.toString().toLowerCase().split("e");
  const [whole = "", fraction = ""] = mantissa.split(".");
  const digits = (whole + fraction).replace(/^0+/, "") || "0";
  return { digits: BigInt(digits), exponent: Number(exponent) - fraction.length };
}

/** Convert a USD amount to smallest units of a token with `decimals` at `usdPrice`. */
export function usdToSmallestUnit(usd: number, usdPrice: number, decimals: number): bigint {
  if (!Number.isFinite(usd) || !Number.isFinite(usdPrice) || usd <= 0 || usdPrice <= 0) return 0n;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new RangeError("Invalid token decimals");
  const amount = decimalParts(usd);
  const price = decimalParts(usdPrice);
  if (price.digits === 0n) return 0n;
  const exponent = amount.exponent - price.exponent + decimals;
  const numerator = amount.digits * 10n ** BigInt(Math.max(exponent, 0));
  const denominator = price.digits * 10n ** BigInt(Math.max(-exponent, 0));
  // Round half up so the stored threshold is not short of the requested USD amount.
  const rounded = (numerator * 2n + denominator) / (denominator * 2n);
  return rounded || 1n;
}

/**
 * Query X Layer QuoterV2 for a live USD price of `row` (0.001 token units -> USDC/USDG).
 * Returns an updated QuoteThreshold or null on any failure (caller falls back to static row).
 */
export async function fetchLiveQuoteThreshold(
  rpc: RpcClient,
  quoterV2: Address,
  row: QuoteThreshold,
  roundCloseUsd: number,
  holderPayoutUsd: number,
  block: bigint | "latest" = "latest",
): Promise<QuoteThreshold | null> {
  const route = parsePriceRoute(row.priceRoute);
  if (!route) return null;
  const amountInExp = Math.max(row.decimals - 3, 0);
  const amountIn = 10n ** BigInt(amountInExp);
  try {
    const res = await readContract<readonly [bigint, bigint, number, bigint]>(
      rpc,
      quoterV2,
      quoterV2Abi,
      "quoteExactInputSingle",
      [
        {
          tokenIn: getAddress(row.address),
          tokenOut: route.stableAddress,
          amountIn,
          fee: route.fee,
          sqrtPriceLimitX96: 0n,
        },
      ],
      block,
    );
    const amountOut = BigInt(res[0] ?? 0n);
    if (amountOut <= 0n) return null;
    const inUnits = Number(amountIn) / 10 ** row.decimals;
    const outUsd = Number(amountOut) / 10 ** route.stableDecimals;
    const usdPrice = outUsd / inUnits;
    if (!Number.isFinite(usdPrice) || usdPrice <= 0) return null;
    return {
      ...row,
      usdPrice,
      roundCloseThreshold: usdToSmallestUnit(roundCloseUsd, usdPrice, row.decimals).toString(),
      holderPayoutThreshold: usdToSmallestUnit(holderPayoutUsd, usdPrice, row.decimals).toString(),
    };
  } catch {
    return null;
  }
}

/** Threshold row of an OKPad coin used as a pair, or null when the quote is not one or could not be read. */
export async function pairCoinRow(
  rpc: RpcClient,
  factory: Address,
  quoterV2: Address,
  table: ThresholdTable,
  quote: Address,
  block: bigint | "latest",
  livePrices: boolean,
): Promise<LivePriceEntry | null> {
  let decimals: number, start: bigint, base: Address, symbol: string;
  try {
    if (!(await readContract<boolean>(rpc, factory, factoryAbi, "isLaunchToken", [quote], block))) return null;
    const config = await readContract<readonly [boolean, number, bigint, bigint, bigint]>(rpc, factory, factoryAbi, "quoteConfig", [quote], block);
    const info = await readContract<{ quote: Address; symbol: string }>(rpc, factory, factoryAbi, "getTokenInfo", [quote], block);
    [decimals, start, base, symbol] = [Number(config[1]), config[2], getAddress(info.quote), info.symbol];
  } catch {
    return null;
  }
  if (start <= 0n) return null;
  const rowAt = (usdPrice: number): QuoteThreshold => ({
    symbol,
    address: getAddress(quote),
    decimals,
    usdPrice,
    roundCloseThreshold: usdToSmallestUnit(table.roundCloseUsd, usdPrice, decimals).toString(),
    holderPayoutThreshold: usdToSmallestUnit(table.holderPayoutUsd, usdPrice, decimals).toString(),
  });
  const staticUsd = PRESET_USD / (Number(start) / 10 ** decimals);
  const fixed = (source: PriceSourceKind, liveUsd?: number): LivePriceEntry => ({ row: rowAt(staticUsd), source, staticUsd, ...(liveUsd === undefined ? {} : { liveUsd }) });
  if (!livePrices) return fixed("static-disabled");
  const baseRow = table.byAddress.get(base.toLowerCase());
  if (!baseRow?.usdPrice) return fixed("static-fallback");
  try {
    const amountIn = start / 1_000n || 1n; // about $3 at listing, small enough not to move the price itself
    const res = await readContract<readonly [bigint, bigint, number, bigint]>(
      rpc, quoterV2, quoterV2Abi, "quoteExactInputSingle",
      [{ tokenIn: getAddress(quote), tokenOut: base, amountIn, fee: 10_000, sqrtPriceLimitX96: 0n }], block,
    );
    const out = (Number(res[0]) / 10 ** baseRow.decimals / 0.99) * baseRow.usdPrice;
    const liveUsd = out / (Number(amountIn) / 10 ** decimals);
    if (!isLivePriceWithinBounds(liveUsd, staticUsd, PAIR_COIN_MAX_DEVIATION_FACTOR)) return fixed("static-clamped", liveUsd);
    return { row: rowAt(liveUsd), source: "live", liveUsd, staticUsd };
  } catch {
    return fixed("static-fallback");
  }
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

/**
 * Resolve threshold with optional live QuoterV2 price refresh (cached per quote in `liveCache`),
 * falling back cleanly to the static thresholds.json row on any error.
 */
export function isLivePriceWithinBounds(liveUsd: number, staticUsd: number | null, factor = LIVE_PRICE_MAX_DEVIATION_FACTOR): boolean {
  if (!Number.isFinite(liveUsd) || liveUsd <= 0) return false;
  if (staticUsd === null || !Number.isFinite(staticUsd) || staticUsd <= 0) return true;
  return liveUsd >= staticUsd / factor && liveUsd <= staticUsd * factor;
}

export async function resolveThresholdFor(
  rpc: RpcClient,
  block: bigint,
  table: ThresholdTable,
  liveCache: Map<string, LivePriceEntry>,
  quote: Address,
  kind: "roundClose" | "holderPayout",
  config: Pick<
    KeeperConfig,
    "roundCloseOverrides" | "minPayout" | "thresholdScaleBps" | "defaultMinPayout" | "livePriceRefresh" | "quoterV2"
  > & { addresses?: Pick<KeeperConfig["addresses"], "factory"> },
): Promise<bigint> {
  const key = quote.toLowerCase();
  const isNative = key === WOKB.toLowerCase();
  const overrides = kind === "roundClose" ? config.roundCloseOverrides : config.minPayout;
  const o = overrides[key] ?? (isNative ? overrides.native : undefined);
  if (o !== undefined) return o;

  const staticRow = table.byAddress.get(key);
  if (staticRow) {
    let effectiveRow = staticRow;
    if (!parsePriceRoute(staticRow.priceRoute)) {
      if (!liveCache.has(key)) {
        liveCache.set(key, { row: null, source: "static-stable", staticUsd: staticRow.usdPrice });
      }
    } else if (!config.livePriceRefresh) {
      if (!liveCache.has(key)) {
        liveCache.set(key, { row: null, source: "static-disabled", staticUsd: staticRow.usdPrice });
      }
    } else {
      if (!liveCache.has(key)) {
        const live = await fetchLiveQuoteThreshold(
          rpc,
          config.quoterV2 ?? DEFAULT_QUOTER_V2,
          staticRow,
          table.roundCloseUsd,
          table.holderPayoutUsd,
          block,
        );
        if (!live || live.usdPrice === null) {
          liveCache.set(key, { row: null, source: "static-fallback", staticUsd: staticRow.usdPrice });
        } else if (!isLivePriceWithinBounds(live.usdPrice, staticRow.usdPrice)) {
          liveCache.set(key, {
            row: null,
            source: "static-clamped",
            liveUsd: live.usdPrice,
            staticUsd: staticRow.usdPrice,
          });
        } else {
          liveCache.set(key, {
            row: live,
            source: "live",
            liveUsd: live.usdPrice,
            staticUsd: staticRow.usdPrice,
          });
        }
      }
      effectiveRow = liveCache.get(key)?.row ?? staticRow;
    }
    const v = BigInt(kind === "roundClose" ? effectiveRow.roundCloseThreshold : effectiveRow.holderPayoutThreshold);
    return (v * config.thresholdScaleBps) / 10_000n;
  }
  if (!isNative && config.addresses?.factory) {
    const entry = liveCache.get(key) ?? (await pairCoinRow(rpc, config.addresses.factory, config.quoterV2 ?? DEFAULT_QUOTER_V2, table, quote, block, config.livePriceRefresh));
    if (entry?.row) {
      liveCache.set(key, entry);
      return (BigInt(kind === "roundClose" ? entry.row.roundCloseThreshold : entry.row.holderPayoutThreshold) * config.thresholdScaleBps) / 10_000n;
    }
  }
  return thresholdFor(table, quote, kind, config);
}

export async function quoteDecimals(rpc: RpcClient, quote: Address): Promise<number> {
  if (quote.toLowerCase() === WOKB.toLowerCase()) return 18;
  return Number(await readContract<number>(rpc, quote, erc20Abi, "decimals"));
}
