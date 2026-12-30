const MAX_CACHE_ENTRIES = 300;

/** Makes room for one more entry: expired entries go first, then the oldest. */
export function trimCache<T extends { staleUntil: number }>(cache: Map<string, T>, now: number, max = MAX_CACHE_ENTRIES): void {
  if (cache.size < max) return;
  for (const [key, entry] of cache) if (entry.staleUntil <= now) cache.delete(key);
  for (const key of cache.keys()) {
    if (cache.size < max) break;
    cache.delete(key);
  }
}
