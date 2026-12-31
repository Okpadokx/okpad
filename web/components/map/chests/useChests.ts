"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChestInfo, ChestList } from "@/lib/chestOrder";

const POLL_MS = 15_000;
const OLD_MS = 60_000;

/**
 * Reads a URL now, every few seconds while the page is open, and when asked. A failed read keeps the last
 * answer. Null as the URL reads nothing.
 */
function usePolled<T>(url: string | null, initial: T | null): { data: T | null; missing: boolean; failed: boolean; refresh: () => void } {
  const [answer, setAnswer] = useState<{ url: string; data: T | null; missing: boolean } | null>(url && initial ? { url, data: initial, missing: false } : null);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);
  const refresh = useCallback(() => {
    if (!url) return;
    const mine = ++round.current;
    fetch(url, { signal: AbortSignal.timeout(12_000) })
      .then(async (response) => {
        if (!response.ok && response.status !== 404) throw new Error("Unavailable");
        const data = response.ok ? ((await response.json()) as T) : null;
        if (round.current !== mine) return;
        setAnswer({ url, data, missing: data === null });
        setFailed(false);
      })
      .catch(() => round.current === mine && setFailed(true));
  }, [url]);
  useEffect(() => {
    setFailed(false);
    refresh();
    const poll = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      round.current += 1;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);
  const now = answer?.url === url ? answer : null;
  return { data: now?.data ?? null, missing: now?.missing ?? false, failed, refresh };
}

export function useChests(ask: { coin?: string | null; opener?: string | null; page: number } | null, initial: ChestList | null = null) {
  const query = new URLSearchParams();
  if (ask?.coin) query.set("coin", ask.coin);
  if (ask?.opener) query.set("opener", ask.opener);
  if (ask) query.set("page", String(ask.page));
  const { data, failed, refresh } = usePolled<ChestList>(ask ? `/api/map/chests?${query}` : null, initial);
  return { list: data, failed, old: data !== null && failed && Date.now() - data.readAt > OLD_MS, refresh };
}

export function useChest(id: number | null) {
  const { data, missing, failed, refresh } = usePolled<{ chest: ChestInfo }>(id ? `/api/map/chests?id=${id}` : null, null);
  return { chest: data?.chest ?? null, missing, failed, refresh };
}
