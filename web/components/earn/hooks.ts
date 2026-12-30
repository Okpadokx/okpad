"use client";

import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { ChainKey } from "@/lib/chains";
import { readUncollectedFees, readWalletDividends, type DividendRead, type PoolFees } from "@/lib/earningsReads";
import type { TokenRow } from "@/lib/rpc";

/** Changes only when the tokens change, not on every refresh of their prices. */
const listKey = (tokens: readonly TokenRow[]) => tokens.map((t) => t.address + t.feeRecipient).join();

/** Null until read. `version` asks for a new read, for example after a claim. */
export function useWalletDividends(chainKey: ChainKey, tokens: TokenRow[], account: Address | null, version: number): DividendRead | null {
  const [data, setData] = useState<DividendRead | null>(null);
  const latest = useRef(tokens);
  latest.current = tokens;
  const key = listKey(tokens);
  useEffect(() => setData(null), [chainKey, account]);
  useEffect(() => {
    if (!account || !key) return;
    let cancelled = false;
    readWalletDividends(chainKey, latest.current, account)
      .catch((): DividendRead => ({ rows: [], paying: new Set(), failed: true }))
      .then((next) => {
        if (!cancelled) setData(next);
      });
    return () => {
      cancelled = true;
    };
  }, [chainKey, account, key, version]);
  return data;
}

/** Null until read. A null entry is a pool that could not be read. */
export function useUncollectedFees(chainKey: ChainKey, tokens: TokenRow[], account: Address | null, version: number): Map<string, PoolFees | null> | null {
  const [data, setData] = useState<Map<string, PoolFees | null> | null>(null);
  const latest = useRef(tokens);
  latest.current = tokens;
  const key = listKey(tokens);
  useEffect(() => setData(null), [chainKey, account]);
  useEffect(() => {
    if (!account || !key) return;
    let cancelled = false;
    readUncollectedFees(chainKey, latest.current)
      .catch(() => new Map<string, PoolFees | null>())
      .then((next) => {
        if (!cancelled) setData(next);
      });
    return () => {
      cancelled = true;
    };
  }, [chainKey, account, key, version]);
  return data;
}
