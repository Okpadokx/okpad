"use client";

import { useMemo, useState } from "react";
import { MapPicture } from "@/components/map/MapPicture";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export type PickRow = TokenRow & { image: string };
export type PickList = { rows: PickRow[]; state: "loading" | "ready" | "failed"; retry: () => void; find: (address: string) => Promise<PickRow | null> };

const MAX_ROWS = 30;

export function ownsCoin(row: Pick<TokenRow, "creator" | "feeRecipient">, account: string | null): boolean {
  const me = account?.toLowerCase();
  return Boolean(me) && (row.creator.toLowerCase() === me || row.feeRecipient.toLowerCase() === me);
}

/** Coins this wallet launched come first. A pasted address also finds coins the short list leaves out. */
export function CoinPicker({ list, account, onPick }: { list: PickList; account: string | null; onPick: (address: string) => void }) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState("");
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.rows
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.symbol.toLowerCase().includes(q) || r.address.toLowerCase() === q)
      .sort((a, b) => Number(ownsCoin(b, account)) - Number(ownsCoin(a, account)) || b.marketCapUsd - a.marketCapUsd)
      .slice(0, MAX_ROWS);
  }, [list.rows, query, account]);

  async function onQuery(value: string) {
    setQuery(value);
    setMissing("");
    const address = value.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(address) || list.rows.some((r) => r.address.toLowerCase() === address)) return;
    const found = await list.find(address).catch(() => null);
    if (!found) setMissing("No coin with this address can take tiles. It has to be launched on OKPad and paired with OKB.");
  }

  return (
    <div className="mt-1">
      <input
        type="search"
        aria-label={t("Search coins")}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("Name, ticker or address")}
        value={query}
        onChange={(event) => void onQuery(event.target.value)}
        className="tap w-full rounded-lg border border-white/15 px-3 text-sm"
      />
      {list.state === "loading" ? (
        <p className="py-3 text-[13px] text-mute" role="status">
          <T>Loading coins…</T>
        </p>
      ) : list.state === "failed" ? (
        <p className="py-3 text-[13px] text-mute" role="status">
          <T>Coins can&apos;t be loaded right now.</T>{" "}
          <button type="button" className="text-ink underline underline-offset-4" onClick={list.retry}>
            <T>Try again</T>
          </button>
        </p>
      ) : rows.length === 0 ? (
        <p className="py-3 text-[13px] text-mute" role="status">
          {missing || (query.trim() ? t("No coin matches. Check the spelling or paste its address.") : t("No coin paired with OKB has been launched yet."))}
        </p>
      ) : (
        <ul className="mt-1 max-h-48 overflow-y-auto overscroll-contain" data-testid="coin-rows">
          {rows.map((r) => (
            <li key={r.address}>
              <button type="button" onClick={() => onPick(r.address.toLowerCase())} className="flex min-h-11 w-full items-center gap-3 rounded px-1 py-1.5 text-left hover:bg-white/[0.06]">
                <MapPicture coin={r} className="w-6 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {r.name} <span className="text-mute">{r.symbol}</span>
                </span>
                {ownsCoin(r, account) ? <span className="shrink-0 text-xs text-mute"><T>Yours</T></span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
