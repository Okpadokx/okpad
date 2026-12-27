import { formatEther, formatGwei } from "viem";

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
  if (n === 0) return "0";
  if (n < 0.0001) return n.toExponential(2);
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function formatQuote(value?: bigint | null, decimals = 18, digits = 4): string {
  if (value === undefined || value === null) return "0";
  const n = Number(value) / 10 ** decimals;
  if (!Number.isFinite(n)) return "0";
  if (n === 0) return "0";
  if (n < 0.0001) return n.toExponential(2);
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function formatTokens(value?: bigint | null, digits = 2): string {
  if (value === undefined || value === null) return "0";
  const n = Number(formatEther(value));
  if (!Number.isFinite(n)) return formatEther(value);
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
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
