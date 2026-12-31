import type { ChainKey } from "./chains";
import { aggregateExploreTokens, visibleExploreTape } from "./config";
import { fetchPoolTrades } from "./marketData";
import { usdVolumeToOkbWei, type MarketTrade } from "./marketDataParsers";
import type { TokenRow, TradeTapeItem } from "./rpc";
import { getLaunchSnapshot } from "./snapshotCache";
import { tokenFromJson } from "./snapshotCodec";
import { rankTopTraders, type TopTraderRow } from "./topTraders";
import type { ActivityTapeItem, PublicActivity } from "./activityCodec";

export type { ActivityTapeItem, ActivityTrader, PublicActivity } from "./activityCodec";
export { tapeFromJson } from "./activityCodec";

const ACTIVITY_FRESH_MS = 15_000;
const ACTIVITY_STALE_MS = 90_000;

type CacheEntry = { value: PublicActivity; freshUntil: number; staleUntil: number };
const cache = new Map<ChainKey, CacheEntry>();
const inflight = new Map<ChainKey, Promise<PublicActivity>>();

function tradeToTapeItem(token: TokenRow, trade: MarketTrade, okbUsd: number): TradeTapeItem {
  const tokenScale = 10 ** (token.tokenDecimals || 18);
  const tokens = Number.isFinite(trade.tokenAmount) ? BigInt(Math.max(0, Math.round(trade.tokenAmount * tokenScale))) : 0n;
  return {
    kind: trade.kind,
    token: token.address,
    trader: trade.trader,
    okb: usdVolumeToOkbWei(trade.volumeUsd, okbUsd),
    tokens,
    txHash: trade.txHash,
    blockNumber: BigInt(Math.max(0, trade.blockNumber)),
    timestamp: trade.timestamp,
    volumeUsd: trade.volumeUsd,
    quoteSymbol: trade.quoteSymbol,
  };
}

function tapeToJson(item: TradeTapeItem): ActivityTapeItem {
  return {
    kind: item.kind,
    token: item.token,
    trader: item.trader,
    okb: item.okb.toString(),
    tokens: item.tokens.toString(),
    txHash: item.txHash,
    blockNumber: item.blockNumber.toString(),
    timestamp: item.timestamp ?? 0,
    volumeUsd: item.volumeUsd ?? 0,
    quoteSymbol: item.quoteSymbol ?? "OKB",
  };
}

async function buildActivity(chainKey: ChainKey): Promise<PublicActivity> {
  const snapshot = await getLaunchSnapshot(chainKey);
  const tokens = snapshot.tokens.map(tokenFromJson);
  const aggregate = aggregateExploreTokens(tokens);
  const okbUsd = Number(snapshot.quoteUsdPrices?.OKB ?? 0);

  const tradeRows = await Promise.all(
    aggregate.map(async (token) => {
      const trades = await fetchPoolTrades(chainKey, token.pool, token.address, token.quoteSymbol).catch(() => []);
      return { token, trades };
    }),
  );

  const tapeItems: TradeTapeItem[] = [];
  const rankSwaps: { token: string; trader: string; okb: bigint; timestamp?: number }[] = [];
  for (const { token, trades } of tradeRows) {
    for (const trade of trades) {
      tapeItems.push(tradeToTapeItem(token, trade, okbUsd > 0 ? okbUsd : token.quoteUsd));
      const volumeUsd = Number.isFinite(trade.volumeUsd) ? Math.max(0, trade.volumeUsd) : 0;
      rankSwaps.push({
        token: token.address,
        trader: trade.trader,
        okb: BigInt(Math.round(volumeUsd * 1_000_000)),
        timestamp: trade.timestamp,
      });
    }
  }

  const visibleTape = visibleExploreTape(tapeItems, tokens)
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0) || Number(b.blockNumber - a.blockNumber))
    .slice(0, 20);

  const ranked: TopTraderRow[] = rankTopTraders(rankSwaps, aggregate);
  return {
    chainKey,
    tape: visibleTape.map(tapeToJson),
    traders: ranked.map((row) => ({ address: row.address, volumeUsd: Number(row.volume) / 1_000_000 })),
  };
}

export async function getPublicActivity(chainKey: ChainKey): Promise<PublicActivity> {
  const now = Date.now();
  const cached = cache.get(chainKey);
  if (cached && cached.freshUntil > now) return cached.value;

  const pending = inflight.get(chainKey);
  if (pending) {
    if (cached && cached.staleUntil > now) return cached.value;
    return pending;
  }

  const task = buildActivity(chainKey)
    .then((value) => {
      const stamped = Date.now();
      cache.set(chainKey, { value, freshUntil: stamped + ACTIVITY_FRESH_MS, staleUntil: stamped + ACTIVITY_STALE_MS });
      return value;
    })
    .finally(() => {
      inflight.delete(chainKey);
    });
  inflight.set(chainKey, task);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}
