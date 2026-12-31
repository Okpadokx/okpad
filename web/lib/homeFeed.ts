/** Sorting, filtering and trending rules for the home page feed. */
import { formatUsdVolume } from "./format.ts";
import { searchText } from "./publicList.ts";
import { pairCoinOf, QUOTE_ASSETS, quoteByAddress, type QuoteGroupId } from "./quotes.ts";

export type FeedSort = "hot" | "mcap" | "volume" | "new";
export type FeedShow = "all" | "watch" | "dividends" | "tax";
/** "all", "group:<id>" for a family of pairs, or "quote:<address>" for one pair. */
export type PairFilter = string;

export type FeedToken = {
  address: string;
  name: string;
  symbol: string;
  quote: string;
  extraTaxBps: number;
  createdAt: bigint;
  marketCap: bigint;
  marketCapUsd: number;
  volume24hUsd: number;
  txns24h: { buys: number; sells: number };
};

export type FeedOptions = { sort: FeedSort; show: FeedShow; pair: PairFilter };

export const DEFAULT_FEED: FeedOptions = { sort: "mcap", show: "all", pair: "all" };

const GROUP_LABELS: Record<QuoteGroupId, string> = {
  blue: "OKB, BTC, ETH, SOL",
  stables: "Stablecoins",
  equities: "Wrapped stocks",
  coins: "OKPad coins",
};

const newestFirst = (a: FeedToken, b: FeedToken) =>
  a.createdAt === b.createdAt ? 0 : a.createdAt > b.createdAt ? -1 : 1;

const activityScore = (t: Pick<FeedToken, "txns24h" | "volume24hUsd">) =>
  tradeCount(t) * 10 + (t.volume24hUsd || 0);

const SORTERS: Record<FeedSort, (a: FeedToken, b: FeedToken) => number> = {
  hot: (a, b) => activityScore(b) - activityScore(a) || SORTERS.mcap(a, b),
  mcap: (a, b) => (b.marketCapUsd || 0) - (a.marketCapUsd || 0) || newestFirst(a, b),
  volume: (a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0) || SORTERS.mcap(a, b),
  new: newestFirst,
};

export function matchesPair(quote: string, pair: PairFilter): boolean {
  if (pair === "all") return true;
  if (pair.startsWith("quote:")) return quote.toLowerCase() === pair.slice(6).toLowerCase();
  // Tokens launched before quotes were stored trade against OKB.
  return "group:" + (quoteByAddress(quote)?.group ?? "blue") === pair;
}

/** True when the name, ticker or address contains the text. Tickers are shown as "$CAT", so that finds "CAT" too. */
export function matchesSearch(token: { name: string; symbol: string; address: string }, query: string): boolean {
  const q = searchText(query);
  return [token.name, token.symbol, "$" + token.symbol.replace(/^\$/, ""), token.address].some((text) => searchText(text).includes(q));
}

export function selectFeed<T extends FeedToken>(
  tokens: readonly T[],
  options: FeedOptions,
  query: string,
  sets: { watchlist: readonly string[]; dividends: ReadonlySet<string> },
): T[] {
  const watched = new Set(sets.watchlist.map((a) => a.toLowerCase()));
  return tokens
    .filter((t) => {
      const address = t.address.toLowerCase();
      if (!matchesSearch(t, query)) return false;
      if (options.show === "watch" && !watched.has(address)) return false;
      if (options.show === "tax" && t.extraTaxBps <= 0) return false;
      if (options.show === "dividends" && !sets.dividends.has(address)) return false;
      return matchesPair(t.quote, options.pair);
    })
    .sort(SORTERS[options.sort]);
}

export function tradeCount(token: Pick<FeedToken, "txns24h">): number {
  return (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
}

/**
 * Tokens that traded in the last 24 hours, busiest first. Empty when nothing traded, or when there
 * are so few tokens that the row would only repeat the list below it.
 */
export function trendingTokens<T extends FeedToken>(tokens: readonly T[], limit = 8): T[] {
  if (tokens.length < 4) return [];
  return tokens
    .filter((t) => activityScore(t) > 0)
    .sort(SORTERS.hot)
    .slice(0, limit);
}

/** The list plus the rows a search found outside it. The listed row wins, because it is refreshed. */
export function withFound<T extends { address: string }>(tokens: readonly T[], found: readonly T[]): readonly T[] {
  if (found.length === 0) return tokens;
  const listed = new Set(tokens.map((t) => t.address.toLowerCase()));
  const extra = found.filter((t) => !listed.has(t.address.toLowerCase()));
  return extra.length === 0 ? tokens : [...tokens, ...extra];
}

/** "12 tokens, $3K traded…", or "500 of 812 tokens…" when the list holds only some of them. */
export function feedTotalText(shown: number, total: number | null, volumeUsd: number): string {
  const some = total !== null && total > shown;
  const count = some ? `${shown} of ${total} tokens are listed here` : `${shown} ${shown === 1 ? "token" : "tokens"}`;
  if (!(volumeUsd > 0)) return count + ".";
  return `${count}${some ? ", with " : ", "}${formatUsdVolume(volumeUsd)} traded in the last 24 hours.`;
}

/** Pair choices: the families, then each pair that a listed token really uses. */
export function pairOptions(tokens: readonly Pick<FeedToken, "quote">[]): {
  groups: { value: PairFilter; label: string }[];
  pairs: { value: PairFilter; label: string }[];
} {
  const used = new Set(tokens.map((t) => t.quote.toLowerCase()));
  return {
    // OKPad coins only appear as a family once a listed token is paired with one.
    groups: (Object.keys(GROUP_LABELS) as QuoteGroupId[]).filter((id) => id !== "coins" || tokens.some((t) => pairCoinOf(t))).map((id) => ({ value: "group:" + id, label: GROUP_LABELS[id] })),
    pairs: QUOTE_ASSETS.filter((q) => used.has(q.address.toLowerCase())).map((q) => ({
      value: "quote:" + q.address.toLowerCase(),
      label: q.symbol,
    })),
  };
}
