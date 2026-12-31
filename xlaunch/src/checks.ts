import { RATE_LIMIT_PER_DAY, RATE_LIMIT_PER_HOUR } from "./config.js";

const WELL_KNOWN = [
  ["bitcoin", "btc"], ["ethereum", "eth"], ["solana", "sol"], ["tether", "usdt"], ["bnb", "bnb"],
  ["xrp", "xrp"], ["dogecoin", "doge"], ["cardano", "ada"], ["tron", "trx"], ["toncoin", "ton"],
  ["avalanche", "avax"], ["chainlink", "link"], ["polkadot", "dot"], ["shiba inu", "shib"],
  ["pepe", "pepe"], ["litecoin", "ltc"], ["uniswap", "uni"], ["usd coin", "usdc"], ["dai", "dai"],
  ["okx", "okx"], ["okb", "okb"],
] as const;

const BANNED = ["okpad", "okpadfamily", "admin", "official"];

export function normalizeLabel(raw: string): string {
  return raw.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function tickerProblem(symbol: string): string | null {
  if (!/^[A-Za-z0-9]{1,12}$/.test(symbol)) return "Ticker must be 1 to 12 letters or digits.";
  return null;
}

export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name is required.";
  if (Buffer.byteLength(trimmed, "utf8") > 32) return "Name must be at most 32 bytes.";
  return null;
}

export function impersonationProblem(name: string, symbol: string): string | null {
  const n = normalizeLabel(name);
  const s = normalizeLabel(symbol);
  if (n.includes("okpad") || s.includes("okpad") || BANNED.includes(n) || BANNED.includes(s)) {
    return "That name or ticker looks like OKPad.";
  }
  for (const [knownName, knownSymbol] of WELL_KNOWN) {
    if (n === normalizeLabel(knownName) || s === knownSymbol || n === knownSymbol) {
      return "That name or ticker matches a well-known coin.";
    }
  }
  return null;
}

export type RateState = { hour: number[]; day: number[] };

export function rateLimitProblem(state: RateState | undefined, now = Date.now()): string | null {
  const hourAgo = now - 60 * 60 * 1000;
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const hour = (state?.hour ?? []).filter((t) => t > hourAgo);
  const day = (state?.day ?? []).filter((t) => t > dayAgo);
  if (hour.length >= RATE_LIMIT_PER_HOUR) return "This X account already launched in the last hour.";
  if (day.length >= RATE_LIMIT_PER_DAY) return "This X account reached the daily launch limit.";
  return null;
}

export function noteLaunch(state: RateState | undefined, now = Date.now()): RateState {
  const hourAgo = now - 60 * 60 * 1000;
  const dayAgo = now - 24 * 60 * 60 * 1000;
  return {
    hour: [...(state?.hour ?? []).filter((t) => t > hourAgo), now],
    day: [...(state?.day ?? []).filter((t) => t > dayAgo), now],
  };
}
