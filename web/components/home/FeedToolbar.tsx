"use client";

import { pairOptions, type FeedOptions, type FeedShow, type FeedSort } from "@/lib/homeFeed";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export type FeedView = "grid" | "list";

const SORTS: { id: FeedSort; label: string }[] = [
  { id: "hot", label: en.home_FeedToolbar.hot },
  { id: "mcap", label: en.token_address_opengraphimage.marketCap },
  { id: "volume", label: en.analytics_DailyChart.volume },
  { id: "new", label: en.leaderboard_LeaderboardView.new },
];

const SHOWS: { id: FeedShow; label: string }[] = [
  { id: "all", label: en.home_FeedToolbar.allTokens },
  { id: "watch", label: en.home_FeedToolbar.watchlist },
  { id: "dividends", label: en.home_FeedToolbar.paysHolders },
  { id: "tax", label: en.home_FeedToolbar.hasATax },
];

const select =
  "h-9 min-w-0 flex-1 rounded-lg border border-line bg-card pl-2.5 pr-1 text-[13px] text-ink sm:w-[136px] sm:flex-none";

export function FeedToolbar({
  tokens,
  options,
  onOptions,
  query,
  setQuery,
  view,
  setView,
}: {
  tokens: TokenRow[];
  options: FeedOptions;
  onOptions: (next: FeedOptions) => void;
  query: string;
  setQuery: (value: string) => void;
  view: FeedView;
  setView: (view: FeedView) => void;
}) {
  const { tx } = useLocale();
  const { groups, pairs } = pairOptions(tokens);
  return (
    <div className="flex min-w-0 flex-col gap-3 border-b border-line md:flex-row md:items-end md:justify-between" data-testid="explore-toolbar">
      <div className="order-2 flex items-end justify-between md:order-1">
        <div className="flex gap-5" role="group" aria-label={tx(en.home_FeedToolbar.sortTokensBy)}>
          {SORTS.map((sort) => {
            const on = options.sort === sort.id;
            return (
              <button
                key={sort.id}
                type="button"
                aria-pressed={on}
                onClick={() => onOptions({ ...options, sort: sort.id })}
                className={`-mb-px border-b-2 pb-2 pt-1 font-display text-sm font-semibold transition-colors ${on ? "border-chrome text-ink" : "border-transparent text-[#C9CED6] hover:text-ink"}`}
              >
                {tx(sort.label)}
              </button>
            );
          })}
        </div>
        <div className="pb-1.5 md:hidden">
          <ViewToggle view={view} setView={setView} />
        </div>
      </div>
      <div className="order-1 flex min-w-0 flex-wrap items-center gap-2 md:order-2 md:flex-nowrap md:pb-2">
        <SearchBox query={query} setQuery={setQuery} />
        <select aria-label={tx(en.home_FeedToolbar.filterByPair)} className={select} value={options.pair} onChange={(e) => onOptions({ ...options, pair: e.target.value })}>
          <option value="all"><T k="home_FeedToolbar.allPairs" /></option>
          <optgroup label={tx(en.home_FeedToolbar.families)}>
            {groups.map((g) => (
              <option key={g.value} value={g.value}>{tx(g.label)}</option>
            ))}
          </optgroup>
          {pairs.length > 0 ? (
            <optgroup label={tx(en.home_FeedToolbar.pairsInUse)}>
              {pairs.map((p) => (
                <option key={p.value} value={p.value}>{tx(p.label)}</option>
              ))}
            </optgroup>
          ) : null}
        </select>
        <select aria-label={tx(en.docs_DocsComponents.show)} className={select} value={options.show} onChange={(e) => onOptions({ ...options, show: e.target.value as FeedShow })}>
          {SHOWS.map((s) => (
            <option key={s.id} value={s.id}>{tx(s.label)}</option>
          ))}
        </select>
        <div className="hidden md:block">
          <ViewToggle view={view} setView={setView} />
        </div>
      </div>
    </div>
  );
}

function SearchBox({ query, setQuery }: { query: string; setQuery: (value: string) => void }) {
  const { tx } = useLocale();
  return (
    <div className="relative w-full min-w-0 md:w-52 lg:w-64">
      <input
        data-token-search
        type="search"
        aria-label={tx(en.home_FeedToolbar.searchTokens)}
        autoComplete="off"
        spellCheck={false}
        className="h-9 w-full rounded-lg border border-line pl-8 pr-9 text-sm text-ink [&::-webkit-search-cancel-button]:hidden"
        placeholder={tx(en.home_FeedToolbar.nameTickerOrAddress)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          if (query) setQuery("");
          else e.currentTarget.blur();
        }}
      />
      <svg aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute" width="14" height="14" viewBox="0 0 16 16">
        <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {query ? (
        <button type="button" aria-label={tx(en.home_FeedToolbar.clearSearch)} className="absolute right-1.5 top-1/2 -translate-y-1/2 px-1.5 py-1 text-xs text-mute hover:text-ink" onClick={() => setQuery("")}><T k="ReferralsPanel.clear" /></button>
      ) : (
        <kbd aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 font-mono text-xs text-mute md:block">
          /
        </kbd>
      )}
    </div>
  );
}

function ViewToggle({ view, setView }: { view: FeedView; setView: (view: FeedView) => void }) {
  const { tx } = useLocale();
  const button = (on: boolean) =>
    `flex h-[34px] w-9 items-center justify-center transition-colors ${on ? "bg-white/10 text-ink" : "text-mute hover:text-ink"}`;
  return (
    <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label={tx(en.home_FeedToolbar.layout)}>
      <button type="button" aria-label={tx(en.home_FeedToolbar.gridView)} aria-pressed={view === "grid"} className={button(view === "grid")} onClick={() => setView("grid")}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" />
        </svg>
      </button>
      <button type="button" aria-label={tx(en.home_FeedToolbar.listView)} aria-pressed={view === "list"} className={button(view === "list")} onClick={() => setView("list")}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M2 3h12v2H2zM2 7h12v2H2zM2 11h12v2H2z" />
        </svg>
      </button>
    </div>
  );
}
