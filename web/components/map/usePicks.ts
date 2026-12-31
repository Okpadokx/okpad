"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PickList, PickRow } from "@/components/map/CoinPicker";
import type { MapCoin } from "@/lib/burnMap";
import { BURN_MAP_EXAMPLE } from "@/lib/burnMapConfig";
import { isHiddenFromPublicLists, visibleExploreTokens } from "@/lib/config";
import { parseMetadata, resolveImageUrl } from "@/lib/metadata";
import { quoteKind } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { fetchTokenSnapshot, fetchWalletSnapshot, fetchLaunchSnapshot } from "@/lib/snapshotClient";

const ready = (row: TokenRow): PickRow => ({ ...row, image: resolveImageUrl(parseMetadata(row.metadataURI).image) });
const canPlay = (row: TokenRow) => quoteKind(row.quote) === "okb" && !row.unread;

/** Coins that can take tiles: launched here, paired with OKB and not hidden. Loaded once the first tile is opened. */
export function usePicks(wanted: boolean, account: string | null, coins: readonly Pick<MapCoin, "address" | "name" | "symbol" | "image">[]): PickList {
  const [rows, setRows] = useState<PickRow[]>([]);
  const [state, setState] = useState<PickList["state"]>("loading");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!wanted || BURN_MAP_EXAMPLE) return;
    let gone = false;
    (account ? fetchWalletSnapshot("mainnet", account) : fetchLaunchSnapshot("mainnet"))
      .then((snapshot) => {
        if (gone) return;
        const next = visibleExploreTokens(snapshot.tokens).filter(canPlay).map(ready);
        setRows((now) => [...next, ...now.filter((r) => !next.some((n) => n.address === r.address))]);
        setState("ready");
      })
      .catch(() => !gone && setState((now) => (now === "ready" ? now : "failed")));
    return () => {
      gone = true;
    };
  }, [wanted, account, tries]);

  const find = useCallback(async (address: string) => {
    const { token, impersonation } = await fetchTokenSnapshot("mainnet", address);
    if (!token || impersonation || isHiddenFromPublicLists(token) || !canPlay(token)) return null;
    const row = ready(token);
    setRows((now) => (now.some((r) => r.address === row.address) ? now : [...now, row]));
    return row;
  }, []);

  const example = useMemo(
    () => (BURN_MAP_EXAMPLE ? coins.flatMap((c, i): PickRow[] => (c.address ? [{ address: c.address, name: c.name, symbol: c.symbol, image: c.image, creator: "", feeRecipient: "", marketCapUsd: 1000 - i } as unknown as PickRow] : [])) : []),
    [coins],
  );
  return { rows: BURN_MAP_EXAMPLE ? example : rows, state: BURN_MAP_EXAMPLE ? "ready" : state, retry: () => { setState("loading"); setTries((n) => n + 1); }, find };
}
