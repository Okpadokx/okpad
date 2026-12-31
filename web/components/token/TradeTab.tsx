"use client";

import { useMemo, useState } from "react";
import Link from "@/components/LocaleLink";
import type { Address } from "viem";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { OpenAddress, SearchNote } from "@/components/home/SearchNote";
import { marketCapText } from "@/components/home/TokenCard";
import { useTokenSearch, type TokenSearch } from "@/components/home/useTokenSearch";
import { TradePanel } from "@/components/token/TradePanel";
import type { ChainKey } from "@/lib/chains";
import { DEFAULT_FEED, selectFeed, withFound } from "@/lib/homeFeed";
import { searchRank, searchText } from "@/lib/publicList";
import { tokenPriceText } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";
import type { TradeSide } from "@/lib/tradeChecks";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

const MAX_ROWS = 40;
const NO_SETS = { watchlist: [], dividends: new Set<string>() };

/** Largest first. With a search the closest names come first, so a small token is not cut off by larger ones. */
export function pickerRows(tokens: readonly TokenRow[], query: string): TokenRow[] {
  const rows = selectFeed(tokens, DEFAULT_FEED, query, NO_SETS);
  const q = searchText(query);
  if (!q) return rows.slice(0, MAX_ROWS);
  // An address that holds the text without being the match gets no rank, and goes last.
  const rank = new Map(rows.map((row) => [row, searchRank(row, q)]));
  const place = (row: TokenRow) => (rank.get(row)! < 0 ? 3 : rank.get(row)!);
  return rows.sort((a, b) => place(a) - place(b)).slice(0, MAX_ROWS);
}

/** Quick swap: pick a token, trade it, move on. Charts and holders stay on the token page. */
export function TradeTab({
  token,
  tokens,
  tokenCount,
  chainKey,
  ready,
  online,
  onSelect,
  onDone,
  onLaunch,
  onRetry,
}: {
  token: TokenRow | null;
  tokens: TokenRow[];
  /** Public tokens in total when `tokens` holds only some of them. */
  tokenCount: number | null;
  chainKey: ChainKey;
  ready: boolean;
  /** False when the last read could not reach X Layer. */
  online: boolean;
  /** `row` is there because a searched token can be missing from the list. */
  onSelect: (address: Address, row?: TokenRow) => void;
  onDone: () => void;
  onLaunch: () => void;
  onRetry: () => void;
}) {
  const { t } = useLocale();
  const [side, setSide] = useState<TradeSide>("buy");
  const [query, setQuery] = useState("");
  /** Phones show the list only while someone is choosing. */
  const [choosing, setChoosing] = useState(false);
  const search = useTokenSearch(query, tokenCount);
  const rows = useMemo(() => pickerRows(withFound(tokens, search.rows), query), [tokens, search.rows, query]);

  const picker = {
    rows,
    search,
    query,
    setQuery,
    selected: token?.address ?? "",
    onPick: (address: Address) => {
      onSelect(address, rows.find((row) => row.address === address));
      setChoosing(false);
    },
  };

  if (!token) return <NoTokens ready={ready} online={online} onLaunch={onLaunch} onRetry={onRetry} />;

  return (
    <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] items-start gap-6 pt-1 sm:pt-4 md:grid-cols-[minmax(0,1fr)_380px] md:gap-8">
      <section aria-label={t("Trade")} className="panel min-w-0 rounded-2xl p-4 md:col-start-2 md:row-start-1">
        <div className="mb-4 flex items-center gap-3">
          <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager className="w-12 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-base font-semibold text-ink">
              {token.name} <span className="text-mute">{token.symbol}</span>
            </h1>
            <p className="truncate text-[13px] text-mute">
              <T><span className="tabular text-ink">{v(marketCapText(token))}</span> market cap,{" "}
              <span className="tabular">{v(tokenPriceText(token))}</span> each</T>
            </p>
          </div>
          <button
            type="button"
            aria-expanded={choosing}
            aria-controls="trade-token-list"
            className="tap shrink-0 rounded-lg border border-line px-3 text-[13px] text-ink hover:border-white/25 md:hidden"
            onClick={() => setChoosing((open) => !open)}
          >
            {choosing ? t("Close") : t("Change")}
          </button>
        </div>
        <div id="trade-token-list" className={choosing ? "mb-4 md:hidden" : "hidden"}>
          {choosing ? <TokenPicker {...picker} /> : null}
        </div>
        <TradePanel token={token} chainKey={chainKey} side={side} onSide={setSide} onDone={onDone} />
        <p className="mt-4 text-[13px]">
          <Link href={`/token/${token.address}`} className="text-cobalt hover:underline">
            <T>Chart, holders and trades for {v(token.symbol)}</T>
          </Link>
        </p>
      </section>
      <section aria-label={t("Tokens")} className="hidden min-w-0 md:col-start-1 md:row-start-1 md:block">
        <TokenPicker {...picker} />
      </section>
    </div>
  );
}

function TokenPicker({
  rows,
  search,
  query,
  setQuery,
  selected,
  onPick,
}: {
  rows: TokenRow[];
  search: TokenSearch;
  query: string;
  setQuery: (value: string) => void;
  selected: string;
  onPick: (address: Address) => void;
}) {
  const { t } = useLocale();
  return (
    <>
      <input
        type="search"
        aria-label={t("Search tokens to trade")}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("Name, ticker or address")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="tap w-full rounded-lg border border-white/15 px-3 text-sm text-ink"
      />
      <SearchNote search={search} className="mt-2" />
      {rows.length === 0 && search.loading ? null : rows.length === 0 ? (
        <p className="mt-3 text-sm text-mute" role="status">
          <T>No token matches &ldquo;{v(query.trim())}&rdquo;. Check the spelling or paste its address. </T><OpenAddress query={query} />
        </p>
      ) : (
        <ul className="mt-2 max-h-[60vh] divide-y divide-white/[0.06] overflow-y-auto" data-testid="trade-token-rows">
          {rows.map((row) => {
            const on = row.address.toLowerCase() === selected.toLowerCase();
            return (
              <li key={row.address}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(row.address)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/[0.04] ${on ? "bg-white/[0.07]" : ""}`}
                >
                  <TokenArtwork address={row.address} image={parseMetadata(row.metadataURI).image} className="w-10 shrink-0 rounded-md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{row.name}</span>
                    <span className="block truncate text-xs text-mute">{row.symbol}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="tabular block text-sm text-ink">{marketCapText(row)}</span>
                    <PriceChange value={row.priceChange24hPct} className="block text-xs" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function NoTokens({ ready, online, onLaunch, onRetry }: { ready: boolean; online: boolean; onLaunch: () => void; onRetry: () => void }) {
  if (!ready) {
    return (
      <p className="min-h-[430px] pt-6 text-sm text-mute" role="status">
        <T>Loading tokens…</T>
      </p>
    );
  }
  const action = "tap rounded-lg px-4 text-sm font-semibold";
  return (
    <section className="max-w-xl pt-4 sm:pt-8" data-testid="trade-empty">
      {online ? (
        <>
          <h1 className="font-display text-[22px] font-semibold leading-tight text-ink sm:text-[28px]"><T>There is nothing to trade yet</T></h1>
          <p className="mt-2 text-[15px] leading-relaxed text-mute">
            <T>Every token launched on OKPad can be bought and sold here within seconds. No one has launched one yet, so yours would be the first on this page.</T>
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className={action + " bg-cta text-cta-ink hover:bg-cta-hover"} onClick={onLaunch}>
              <T>Launch a token</T>
            </button>
            <Link href="/docs" className={action + " inline-flex items-center border border-line text-ink hover:border-white/25"}>
              <T>How it works</T>
            </Link>
          </div>
        </>
      ) : (
        <>
          <h1 className="font-display text-[22px] font-semibold leading-tight text-ink sm:text-[28px]"><T>Tokens can&apos;t be loaded right now</T></h1>
          <p className="mt-2 text-[15px] leading-relaxed text-mute"><T>X Layer isn&apos;t answering. This page keeps trying, or you can try again now.</T></p>
          <button type="button" className={action + " mt-5 border border-line text-ink hover:border-white/25"} onClick={onRetry}>
            <T>Try again</T>
          </button>
        </>
      )}
    </section>
  );
}
