import { QUOTE_ASSETS, type QuoteAsset } from "./quotes.ts";

/** Company and fund names for the wrapped stock pairs, so people can search "nvidia" as well as "NVDA". */
const STOCK_NAMES: Record<string, string> = {
  NVDA: "Nvidia",
  TSLA: "Tesla",
  AAPL: "Apple",
  SPY: "S&P 500 fund",
  MSTR: "Strategy (MicroStrategy)",
  META: "Meta (Facebook)",
  GOOGL: "Alphabet (Google)",
  MSFT: "Microsoft",
  CRCL: "Circle",
  QQQ: "Nasdaq 100 fund",
  GME: "GameStop",
  "BRK.B": "Berkshire Hathaway",
  KO: "Coca-Cola",
  MCD: "McDonald's",
  TTWO: "Take-Two Interactive",
  BABA: "Alibaba",
};

const COIN_NAMES: Record<string, string> = { OKB: "OKX coin", xBTC: "Bitcoin", xETH: "Ethereum", xSOL: "Solana", USDC: "Circle dollar", USDT0: "Tether dollar" };

const FUNDS = new Set(["SPY", "QQQ"]);

export type PairGroup = { id: string; label: string; items: QuoteAsset[] };

/** The short code people know: "NVDA" for the wrapped token wNVDAx, "OKB" for OKB. */
export function pairCode(asset: QuoteAsset): string {
  return asset.group === "equities" ? (asset.ticker ?? asset.symbol) : asset.symbol;
}

export function pairName(asset: QuoteAsset): string {
  if (asset.group === "equities") return STOCK_NAMES[asset.ticker ?? ""] ?? asset.name;
  return COIN_NAMES[asset.id] ?? asset.name;
}

const NO_COINS: ReadonlySet<string> = new Set();

const GROUPS: { id: string; label: string; has: (asset: QuoteAsset) => boolean }[] = [
  { id: "crypto", label: "Crypto", has: (a) => a.group === "blue" },
  { id: "stables", label: "Stablecoins", has: (a) => a.group === "stables" },
  { id: "coins", label: "OKPad coins", has: (a) => a.group === "coins" },
  { id: "funds", label: "Index funds", has: (a) => a.group === "equities" && FUNDS.has(a.ticker ?? "") },
  { id: "stocks", label: "Stocks", has: (a) => a.group === "equities" && !FUNDS.has(a.ticker ?? "") },
];

/**
 * Pairs that match the search, in groups. Empty groups are left out. OKPad coins are only offered when their id is in
 * `usable` (lib/pairCoinStatus.ts), so the group does not exist until one was checked on chain.
 */
export function pairGroups(query = "", usable: ReadonlySet<string> = NO_COINS, searchAddresses = true): PairGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (asset: QuoteAsset) => {
    const haystack = [asset.symbol, asset.name, asset.ticker ?? "", pairName(asset), ...(searchAddresses ? [asset.address] : [])].join(" ").toLowerCase();
    return words.every((word) => haystack.includes(word));
  };
  return GROUPS.map(({ id, label, has }) => ({
    id,
    label,
    items: QUOTE_ASSETS.filter((asset) => has(asset) && matches(asset) && (asset.kind !== "coin" || usable.has(asset.id))),
  })).filter((group) => group.items.length > 0);
}

/** Address searches only select entries already present in the visible pair list. */
export function pairAddressSearchStatus(query: string, visible: readonly { address: string }[]): "invalid" | "listed" | "unavailable" | null {
  const address = query.trim().toLowerCase();
  if (!address.startsWith("0x")) return null;
  if (!/^0x[0-9a-f]{40}$/.test(address)) return "invalid";
  return visible.some((asset) => asset.address.toLowerCase() === address) ? "listed" : "unavailable";
}

/** The address-specific picker guidance is opt-in until the release is approved. */
export function pairAddressSearchEnabled(value: string | undefined): boolean {
  return value === "true";
}
