/** Ranking rules for the leaderboard. Everything here covers the last 24 hours. */
import { CREATOR_BPS, POOL_FEE } from "./config.ts";
import { creatorFeeOnVolume } from "./tradeFlow.ts";

export type BoardSort = "volume" | "mcap" | "change" | "trades";

export type BoardToken = {
  address: string;
  creator: string;
  createdAt: bigint;
  marketCapUsd: number;
  volume24hUsd: number;
  priceChange24hPct: number | null;
  txns24h: { buys: number; sells: number };
  /** In the pair coin. A cap above the starting one means the token traded. */
  marketCap?: bigint;
  startingMc?: bigint;
};

export type BoardTrade = { txHash: string; kind: "buy" | "sell"; trader: string; volumeUsd: number; timestamp: number };

export type CreatorRow = { address: string; tokens: number; volumeUsd: number; earnedUsd: number };
export type TraderRow = { address: string; boughtUsd: number; buys: number };

const DAY_SECONDS = 86_400;
const trades = (t: BoardToken) => (t.txns24h?.buys ?? 0) + (t.txns24h?.sells ?? 0);
const byCap = (a: BoardToken, b: BoardToken) =>
  (b.marketCapUsd || 0) - (a.marketCapUsd || 0) || Number(b.createdAt - a.createdAt);

const SORTERS: Record<BoardSort, (a: BoardToken, b: BoardToken) => number> = {
  volume: (a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0) || byCap(a, b),
  mcap: byCap,
  change: (a, b) => {
    // Tokens without a price a day ago go last instead of counting as 0%.
    const left = a.priceChange24hPct ?? null;
    const right = b.priceChange24hPct ?? null;
    if (left === null || right === null) return left === right ? byCap(a, b) : left === null ? 1 : -1;
    return right - left || byCap(a, b);
  },
  trades: (a, b) => trades(b) - trades(a) || byCap(a, b),
};

export function rankTokens<T extends BoardToken>(tokens: readonly T[], sort: BoardSort): T[] {
  return [...tokens].sort(SORTERS[sort]);
}

/** Estimated creator side of the pool fee on a token's last 24 hours. Leaves out any extra tax. */
export function creatorEarned(token: Pick<BoardToken, "volume24hUsd">): number {
  return creatorFeeOnVolume(token.volume24hUsd, POOL_FEE, CREATOR_BPS);
}

/** Wallets by what their tokens earned. Tokens that pay their holders count as launched, not as earnings. */
export function rankCreators(tokens: readonly BoardToken[], paysHolders: ReadonlySet<string>, limit = 10): CreatorRow[] {
  const rows = new Map<string, CreatorRow>();
  for (const token of tokens) {
    const key = token.creator.toLowerCase();
    const row = rows.get(key) ?? { address: token.creator, tokens: 0, volumeUsd: 0, earnedUsd: 0 };
    row.tokens += 1;
    row.volumeUsd += token.volume24hUsd || 0;
    if (!paysHolders.has(token.address.toLowerCase())) row.earnedUsd += creatorEarned(token);
    rows.set(key, row);
  }
  return [...rows.values()]
    .sort((a, b) => b.earnedUsd - a.earnedUsd || b.volumeUsd - a.volumeUsd || b.tokens - a.tokens)
    .slice(0, limit);
}

/**
 * Wallets by value bought. Sells are left out because the pool often records the router as the
 * seller, and `ignore` drops routers and other contracts that are not people.
 */
export function rankTraders(
  list: readonly BoardTrade[],
  ignore: ReadonlySet<string>,
  nowSeconds: number,
  limit = 10,
): TraderRow[] {
  const rows = new Map<string, TraderRow>();
  for (const trade of list) {
    const key = trade.trader.toLowerCase();
    if (trade.kind !== "buy" || !(trade.volumeUsd > 0) || /^0x0{40}$/.test(key) || ignore.has(key)) continue;
    if (trade.timestamp < nowSeconds - DAY_SECONDS) continue;
    const row = rows.get(key) ?? { address: trade.trader, boughtUsd: 0, buys: 0 };
    row.boughtUsd += trade.volumeUsd;
    row.buys += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.boughtUsd - a.boughtUsd).slice(0, limit);
}

/**
 * The tokens whose recent trades are worth loading for the trader ranking. The trade counts come from an
 * outside service and are zero while it is down, so tokens whose price moved are asked for as well.
 */
export function busiestTokens<T extends BoardToken>(tokens: readonly T[], limit: number): T[] {
  const counted = rankTokens(tokens.filter((t) => trades(t) > 0), "trades");
  const moved = tokens.filter((t) => trades(t) === 0 && (t.marketCap ?? 0n) * 100n > (t.startingMc ?? 0n) * 102n);
  return [...counted, ...rankTokens(moved, "mcap")].slice(0, limit);
}

export type TraderBoard = { rows: TraderRow[]; /** Tokens whose trades could not be loaded. */ failed: number; asked: number };

/** Loads the latest trades of these tokens and ranks their buyers. A failed read is counted, never taken for "no trades". */
export async function readTraderBoard(
  tokens: readonly Pick<BoardToken, "address">[],
  readTrades: (address: string) => Promise<readonly BoardTrade[]>,
  options: { ignore: ReadonlySet<string>; since: number; nowSeconds: number },
): Promise<TraderBoard> {
  const lists = await Promise.all(tokens.map((token) => readTrades(token.address).catch(() => null)));
  const list = lists.flatMap((rows) => rows ?? []).filter((trade) => trade.timestamp >= options.since);
  return { rows: rankTraders(list, options.ignore, options.nowSeconds), failed: lists.filter((rows) => rows === null).length, asked: tokens.length };
}
