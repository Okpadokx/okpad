"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedView } from "@/components/home/FeedToolbar";
import type { ChainKey } from "@/lib/chains";
import { resolveDividendPool } from "@/lib/dividends";
import type { TokenRow } from "@/lib/rpc";
import { readWatchlist, toggleWatchlist } from "@/lib/watchlist";

const SPARK_REFRESH_MS = 5 * 60_000;
const VIEW_KEY = "okpad.home-view";

/** Real 24 hour price lines by lower-case token address. Empty until loaded, and when unavailable. */
export function useSparklines(chainKey: ChainKey, enabled: boolean): Record<string, number[]> {
  const [series, setSeries] = useState<Record<string, number[]>>({});
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      fetch("/api/sparklines?chain=" + chainKey)
        .then((res) => (res.ok ? (res.json() as Promise<{ series?: Record<string, number[]> }>) : null))
        .then((data) => {
          if (!cancelled && data?.series) setSeries(data.series);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, SPARK_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [chainKey, enabled]);
  return series;
}

/** Which tokens send their creator fees to holders. Read from chain only while that filter is on. */
export function useDividendTokens(chainKey: ChainKey, tokens: TokenRow[], enabled: boolean) {
  const cache = useRef(new Map<string, boolean>());
  const [state, setState] = useState<{ tokens: Set<string>; checked: boolean }>({ tokens: new Set(), checked: false });
  useEffect(() => {
    if (!enabled || tokens.length === 0) return;
    let cancelled = false;
    void Promise.all(
      tokens.map(async (token) => {
        const address = token.address.toLowerCase();
        const key = chainKey + ":" + address;
        if (!cache.current.has(key)) {
          const resolved = await resolveDividendPool(chainKey, token).catch(() => null);
          if (resolved) cache.current.set(key, resolved.enabled);
        }
        return cache.current.get(key) ? address : null;
      }),
    ).then((rows) => {
      if (!cancelled) setState({ tokens: new Set(rows.filter((row): row is string => row !== null)), checked: true });
    });
    return () => {
      cancelled = true;
    };
  }, [chainKey, tokens, enabled]);
  return state;
}

export function useWatchlist() {
  const [watchlist, setWatchlist] = useState<string[]>([]);
  useEffect(() => setWatchlist(readWatchlist()), []);
  const toggle = useCallback((address: string) => setWatchlist(toggleWatchlist(address)), []);
  return { watchlist, toggle };
}

/** Grid or list, remembered on this device. */
export function useFeedView(): [FeedView, (view: FeedView) => void] {
  const [view, setView] = useState<FeedView>("grid");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {
      /* storage is blocked: keep the default */
    }
  }, []);
  const change = useCallback((next: FeedView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* storage is blocked: the choice lasts until the page closes */
    }
  }, []);
  return [view, change];
}
