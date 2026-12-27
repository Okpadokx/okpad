const KEY = "okpad.watchlist";

export function readWatchlist(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string").map((item) => item.toLowerCase());
  } catch {
    return [];
  }
}

export function writeWatchlist(addresses: string[]) {
  window.localStorage.setItem(KEY, JSON.stringify([...new Set(addresses.map((item) => item.toLowerCase()))]));
}

export function toggleWatchlist(address: string): string[] {
  const current = readWatchlist();
  const key = address.toLowerCase();
  const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
  writeWatchlist(next);
  return next;
}
