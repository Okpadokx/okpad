const KEY = "okpad.watchlist";
/** Used when the browser blocks storage, so the star still works until the page closes. */
let unsaved: string[] | null = null;

export function readWatchlist(): string[] {
  if (typeof window === "undefined") return [];
  if (unsaved) return unsaved;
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
  const next = [...new Set(addresses.map((item) => item.toLowerCase()))];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    unsaved = null;
  } catch {
    unsaved = next;
  }
}

export function toggleWatchlist(address: string): string[] {
  const current = readWatchlist();
  const key = address.toLowerCase();
  const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
  writeWatchlist(next);
  return next;
}
