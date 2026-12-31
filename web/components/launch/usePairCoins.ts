"use client";

import { useEffect, useState } from "react";
import type { ChainKey } from "@/lib/chains";
import { PAIR_COINS } from "@/lib/pairCoins";
import { readUsablePairCoins } from "@/lib/pairCoinStatus";

const NONE: ReadonlySet<string> = new Set();
const REFRESH_MS = 60_000;

/** Ids of the OKPad coins that can be picked as a pair now, or null while that is being checked. Reads nothing when none are listed. */
export function usePairCoins(chainKey: ChainKey): ReadonlySet<string> | null {
  const [usable, setUsable] = useState<ReadonlySet<string> | null>(PAIR_COINS.length > 0 ? null : NONE);
  useEffect(() => {
    if (PAIR_COINS.length === 0) return;
    let cancelled = false;
    const load = () =>
      readUsablePairCoins(chainKey)
        .catch(() => NONE)
        .then((ids) => {
          if (!cancelled) setUsable(ids);
        });
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [chainKey]);
  return usable;
}
