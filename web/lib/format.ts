import { formatEther, formatGwei } from "viem";
import { pairCoinOf } from "./quotes.ts";

const SUBSCRIPTS = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"] as const;

function subscript(value: number): string {
  return String(value)
    .split("")
    .map((digit) => SUBSCRIPTS[Number(digit)] ?? digit)
    .join("");
}

function trimZeros(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "").replace(/\.$/u, "");
}

function plainDecimal(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "0";
  return trimZeros(Math.abs(value).toFixed(digits));
}

export function formatDexNumber(value?: number | null, digits = 4): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value === 0) return "0";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1) {
    return `${sign}${abs.toLocaleString("en-US", { maximumFractionDigits: digits })}`;
  }
  if (abs >= 0.0001) {
    return `${sign}${plainDecimal(abs, Math.max(digits, 6))}`;
  }
  const fixed = abs.toFixed(18);
  const fraction = fixed.split(".")[1] ?? "";
  let zeros = 0;
  while (zeros < fraction.length && fraction[zeros] === "0") zeros += 1;
  const significant = fraction.slice(zeros, zeros + 3).replace(/0+$/u, "") || "0";
  if (zeros >= 4) return `${sign}0.0${subscript(zeros)}${significant}`;
  return `${sign}0.${"0".repeat(zeros)}${significant}`;
}

export function formatUsdPrice(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) return "$0";
  if (value >= 1) {
    return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value >= 100 ? 2 : 4 })}`;
  }
  if (value >= 0.01) return `$${plainDecimal(value, 4)}`;
  return `$${formatDexNumber(value, 4)}`;
}

type Priced = { priceUsd: number; price: bigint; quoteDecimals: number; quoteSymbol: string; quote?: string; marketCap?: bigint; totalSupply?: bigint; tokenDecimals?: number; pricePrecision?: number };

/** "~" in front of dollar amounts that go through another OKPad coin's own pool, which can be small and move fast. */
export function aboutUsd(token: { quote?: string | null }): "~" | "" {
  return pairCoinOf(token) ? "~" : "";
}

/** One token in the pair's coin. Market cap keeps raw quote units. A stored price may carry extra decimals on new rows. */
export function quotePerToken(token: Pick<Priced, "price" | "quoteDecimals" | "marketCap" | "totalSupply" | "tokenDecimals" | "pricePrecision">): number {
  if (!token.marketCap || !token.totalSupply) {
    const extra = Number(token.pricePrecision ?? 0);
    const decimals = token.quoteDecimals + (Number.isInteger(extra) && extra > 0 ? extra : 0);
    return Number(token.price) / 10 ** decimals;
  }
  return Number(token.marketCap) / 10 ** token.quoteDecimals / (Number(token.totalSupply) / 10 ** (token.tokenDecimals ?? 18));
}

/** Price of one token in dollars, or in the pair's own asset when no dollar price is known. A live token never costs $0. */
export function tokenPriceText(token: Priced): string {
  if (token.priceUsd > 0) return aboutUsd(token) + formatUsdPrice(token.priceUsd);
  const price = quotePerToken(token);
  if (!(price > 0)) return "No price yet";
  return `${formatDexNumber(price, 4)} ${token.quoteSymbol}`;
}

/** Dollars traded. With trades but no dollar price the amount is unknown, which is not the same as zero. */
export function volumeText(volumeUsd: number, trades: number): string {
  return volumeUsd > 0 || trades === 0 ? formatUsdVolume(volumeUsd) : "Unknown";
}

export function formatUsdVolume(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) return "$0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (abs >= 0.01) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return formatUsdPrice(value);
}

export function formatPctChange(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

/** Convert a chain timestamp only when it fits the JavaScript date range. */
export function timestampIso(timestampSec: bigint): string | null {
  if (timestampSec <= 0n || timestampSec > 8_640_000_000_000n) return null;
  return new Date(Number(timestampSec) * 1000).toISOString();
}

export function formatRelativeTime(timestampSec?: number | null): string {
  if (!timestampSec || !Number.isFinite(timestampSec) || timestampSec <= 0) return "—";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Math.floor(timestampSec));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function formatPoolLiquidity(value?: bigint | null): string {
  if (value === undefined || value === null || value <= 0n) return "0";
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return "0";
  const scaled = raw / 1e18;
  const n = Number.isFinite(scaled) && scaled >= 1 ? scaled : raw;
  const steps: [number, string][] = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [div, suffix] of steps) {
    if (n >= div) {
      const compact = n / div;
      const text =
        compact >= 1000
          ? compact.toLocaleString("en-US", { maximumFractionDigits: 2 })
          : compact.toFixed(2).replace(/\.00$/u, "").replace(/(\.\d)0$/u, "$1");
      return `${text}${suffix}`;
    }
  }
  if (n >= 100) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function formatUsdCompact(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) return "$0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${Math.round(value).toLocaleString("en-US")}`;
  return formatUsdPrice(value);
}

export function quoteUnits(value?: bigint | null, decimals = 18): number {
  if (value === undefined || value === null) return 0;
  return Number(value) / 10 ** decimals;
}

export function shortAddr(addr?: string | null): string {
  if (!addr) return "n/a";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function pillAddr(addr?: string | null): string {
  if (!addr) return "n/a";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function formatOkb(value?: bigint | null, digits = 4): string {
  if (value === undefined || value === null) return "0";
  const n = Number(formatEther(value));
  if (!Number.isFinite(n)) return formatEther(value);
  return formatDexNumber(n, digits);
}

export function formatQuote(value?: bigint | null, decimals = 18, digits = 4): string {
  if (value === undefined || value === null) return "0";
  const n = Number(value) / 10 ** decimals;
  if (!Number.isFinite(n)) return "0";
  return formatDexNumber(n, digits);
}

export function formatTokens(value?: bigint | null, digits = 2): string {
  if (value === undefined || value === null) return "0";
  const n = Number(formatEther(value));
  if (!Number.isFinite(n)) return formatEther(value);
  return formatDexNumber(n, digits);
}

export function formatGas(value?: bigint | null): string {
  if (value === undefined || value === null) return "n/a";
  return `${Number(formatGwei(value)).toLocaleString("en-US", { maximumFractionDigits: 4 })} gwei`;
}

export function parseOkb(input: string): bigint {
  const trimmed = input.trim();
  if (!trimmed) return 0n;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new Error("Enter a valid amount.");
  const [whole, frac = ""] = trimmed.split(".");
  if (frac.length > 18) throw new Error("Amount has more than 18 decimal places.");
  const fracPadded = (frac + "0".repeat(18)).slice(0, 18);
  const value = BigInt(whole || "0") * 10n ** 18n + BigInt(fracPadded || "0");
  if (value > 1_000_000n * 10n ** 18n) throw new Error("Amount is too large.");
  return value;
}

export function parseQuoteUnits(input: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("Unsupported token decimals.");
  }
  const trimmed = input.trim();
  if (!trimmed) return 0n;
  // Accept ".5" and "5." as well as "5" and "5.5"; a bare "." is still rejected.
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) throw new Error("Enter a valid amount.");
  const [whole, frac = ""] = trimmed.split(".");
  if (frac.length > decimals) {
    throw new Error(`Amount has more than ${decimals} decimal places.`);
  }
  const scale = 10n ** BigInt(decimals);
  const fracPadded = decimals === 0 ? "" : (frac + "0".repeat(decimals)).slice(0, decimals);
  const value = BigInt(whole || "0") * scale + BigInt(fracPadded || "0");
  if (value > 1_000_000_000n * scale) throw new Error("Amount is too large.");
  return value;
}

/**
 * Parses a trade input amount.
 *
 * Buys spend OKB (or an ERC-20 quote with its own decimals). Sells spend launch tokens,
 * which always have 18 decimals and a 1B supply, so the 1,000,000 OKB ceiling in parseOkb
 * must not apply to them: selling more than 1,000,000 tokens is normal. The same goes for buying with another
 * OKPad coin (`payingWithCoin`).
 */
export function parseTradeAmount(input: string, side: "buy" | "sell", inputDecimals: number, payingWithCoin = false): bigint {
  if (side === "sell" || payingWithCoin) return parseQuoteUnits(input, side === "sell" ? 18 : inputDecimals);
  if (inputDecimals === 18) return parseOkb(input);
  return parseQuoteUnits(input, inputDecimals);
}

export type PoolQuoteLiquidity = {
  /** Quote asset actually held by the pool, e.g. "0.0059 OKB". */
  value: string;
  /** USD value of that quote amount, e.g. "$0.51". Empty when no USD price is known. */
  usd: string;
};

function quoteUnitsToDecimalString(amount: bigint, decimals: number): string {
  const safeDecimals = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 18;
  const base = 10n ** BigInt(safeDecimals);
  const whole = amount / base;
  const fraction = (amount % base).toString().padStart(safeDecimals, "0").replace(/0+$/u, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/**
 * Liquidity shown on token cards: the quote asset actually sitting in the pool
 * (not Uniswap's raw in-range L value), scaled by that quote's own decimals,
 * plus its USD value when the quote's USD price is known.
 */
export function formatPoolQuoteLiquidity(
  amount: bigint | null | undefined,
  decimals = 18,
  symbol = "OKB",
  quoteUsd?: number | null,
): PoolQuoteLiquidity {
  if (amount === undefined || amount === null) return { value: "—", usd: "" };
  const safeDecimals = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 18;
  const units = Number(quoteUnitsToDecimalString(amount, safeDecimals));
  const value = `${amount > 0n && units < 0.0001 ? "<0.0001" : formatDexNumber(units, 4)} ${symbol}`;
  if (amount === 0n) return { value, usd: "$0" };
  if (quoteUsd === undefined || quoteUsd === null || !Number.isFinite(quoteUsd) || quoteUsd <= 0) {
    return { value, usd: "" };
  }
  const usdValue = units * quoteUsd;
  const usd = usdValue > 0 && usdValue < 0.01 ? "<$0.01" : formatUsdVolume(usdValue);
  return { value, usd };
}
