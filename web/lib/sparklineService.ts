import type { ChainKey } from "./chains";
import { fetchPoolOhlcv } from "./marketData";
import { getLaunchSnapshot } from "./snapshotCache";
import { sparkFromCandles } from "./sparkline";

const FRESH_MS = 10 * 60_000;
const MAX_TOKENS = 40;
/** GeckoTerminal's free tier is shared with the token pages, so only a few pools are read per request. */
const MAX_READS = 10;
const CONCURRENCY = 3;

const cache = new Map<string, { series: number[] | null; expires: number }>();

/** Real 24 hour price lines by token address. Tokens without enough trades are left out. */
export async function readSparklines(chainKey: ChainKey): Promise<Record<string, number[]>> {
  const snapshot = await getLaunchSnapshot(chainKey);
  const traded = snapshot.tokens
    .filter((t) => t.txns24h.buys + t.txns24h.sells > 0)
    .sort((a, b) => Number(b.volume24hUsd) - Number(a.volume24hUsd))
    .slice(0, MAX_TOKENS);
  const now = Date.now();
  const queue = traded.filter((t) => (cache.get(t.pool.toLowerCase())?.expires ?? 0) <= now).slice(0, MAX_READS);
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let token = queue.shift(); token; token = queue.shift()) {
        const candles = await fetchPoolOhlcv(chainKey, token.pool, "15m").catch(() => []);
        const series = sparkFromCandles(candles, Math.floor(Date.now() / 1000));
        const key = token.pool.toLowerCase();
        // An empty answer can be a rate limit, so ask again sooner and keep the last line meanwhile.
        cache.set(key, {
          series: series ?? cache.get(key)?.series ?? null,
          expires: Date.now() + (candles.length > 0 ? FRESH_MS : FRESH_MS / 10),
        });
      }
    }),
  );
  const out: Record<string, number[]> = {};
  for (const token of traded) {
    const series = cache.get(token.pool.toLowerCase())?.series;
    if (series) out[token.address.toLowerCase()] = series;
  }
  return out;
}
