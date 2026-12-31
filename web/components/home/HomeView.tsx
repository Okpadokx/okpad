"use client";

import { useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type { Address } from "viem";
import { FeedToolbar } from "@/components/home/FeedToolbar";
import { HomeIntro } from "@/components/home/HomeIntro";
import { useDividendTokens, useFeedView, useSparklines, useWatchlist } from "@/components/home/hooks";
import { LatestTrades } from "@/components/home/LatestTrades";
import { LiveTrades } from "@/components/home/LiveTrades";
import { LaunchSteps } from "@/components/home/LaunchSteps";
import { QuickBuyBar } from "@/components/home/QuickBuyBar";
import { OpenAddress, SearchNote } from "@/components/home/SearchNote";
import { TokenCard } from "@/components/home/TokenCard";
import { TokenTable } from "@/components/home/TokenTable";
import { TrendingRow } from "@/components/home/TrendingRow";
import { useQuickBuy } from "@/components/home/useQuickBuy";
import { useTokenSearch } from "@/components/home/useTokenSearch";
import type { TradeStart } from "@/components/token/useTrade";
import type { ChainKey } from "@/lib/chains";
import { DEFAULT_FEED, feedTotalText, selectFeed, trendingTokens, withFound, type FeedOptions } from "@/lib/homeFeed";
import { INCOMPLETE_LIST_TEXT } from "@/lib/publicList";
import type { TokenRow, TradeTapeItem } from "@/lib/rpc";

/** The trade code loads with the first quick buy, not with the page. */
const QuickBuyRun = dynamic(() => import("@/components/home/QuickBuyRun").then((m) => m.QuickBuyRun));

const EAGER_CARDS = 5;

export function HomeView({
  chainKey,
  explorer,
  tokens: liveTokens,
  tokenCount,
  incomplete,
  tape,
  ready,
  online,
  launchFee,
  query,
  setQuery,
  options,
  setOptions,
  onLaunch,
  onTrade,
  onDone,
  onRetry,
}: {
  chainKey: ChainKey;
  explorer: string;
  tokens: TokenRow[];
  /** Public tokens in total when `tokens` holds only some of them. */
  tokenCount: number | null;
  /** True when one set of OKPad contracts could not be read. */
  incomplete: boolean;
  tape: TradeTapeItem[];
  ready: boolean;
  /** False when the last read could not reach X Layer. */
  online: boolean;
  launchFee: bigint | null;
  query: string;
  setQuery: (value: string) => void;
  options: FeedOptions;
  setOptions: (next: FeedOptions) => void;
  onLaunch: () => void;
  /** `row` is there because a searched token can be missing from the list. */
  onTrade: (address: Address, row?: TokenRow, start?: TradeStart) => void;
  /** A quick buy went through. */
  onDone: () => void;
  onRetry: () => void;
}) {
  // An empty answer while X Layer cannot be reached is a failed read, so keep showing the last list.
  const lastTokens = useRef<TokenRow[]>(liveTokens);
  if (liveTokens.length > 0 || online) lastTokens.current = liveTokens;
  const tokens = lastTokens.current;

  const { watchlist, toggle } = useWatchlist();
  const [view, setView] = useFeedView();
  const sparks = useSparklines(chainKey, tokens.length > 0);
  const search = useTokenSearch(query, tokenCount);
  const searched = useMemo(() => withFound(tokens, search.rows) as TokenRow[], [tokens, search.rows]);
  const dividends = useDividendTokens(chainKey, searched, options.show === "dividends");
  const trending = useMemo(() => trendingTokens(tokens), [tokens]);
  const feed = useMemo(
    () => selectFeed(searched, options, query, { watchlist, dividends: dividends.tokens }),
    [searched, options, query, watchlist, dividends.tokens],
  );
  const router = useRouter();
  // The coin's own page shows its warnings. The Trade tab carries on with the amount that was picked here.
  const openForm = (token: TokenRow, warned = Boolean(token.brandWarning)) =>
    warned
      ? router.push("/token/" + token.address)
      : onTrade(token.address, token, { token: token.address, okb: quick.settings.okb, slippage: quick.settings.slippage });
  const quick = useQuickBuy(openForm);
  const quickAction = quick.settings.on ? { okb: quick.settings.okb, busy: quick.busy, onBuy: quick.buy } : null;
  const volume = tokens.reduce((sum, t) => sum + (t.volume24hUsd || 0), 0);

  // With nothing listed, the launch steps carry the button, so the header does not repeat it.
  const showsSteps = tokens.length === 0 && ready && online;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5 sm:gap-6">
      <HomeIntro chainKey={chainKey} launchFee={launchFee} onLaunch={showsSteps ? null : onLaunch} />
      {tokens.length > 0 ? (
        <>
          <LiveTrades trades={tape} tokens={tokens} />
          <TrendingRow tokens={trending} sparks={sparks} />
          <section aria-label="Tokens" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
            <FeedToolbar
              tokens={tokens}
              options={options}
              onOptions={setOptions}
              query={query}
              setQuery={setQuery}
              view={view}
              setView={setView}
              quickBuy={quick.settings.on}
              setQuickBuy={(on) => quick.change({ ...quick.settings, on })}
            />
            {quick.settings.on ? <QuickBuyBar settings={quick.settings} onChange={quick.change} /> : null}
            <SearchNote search={search} />
            {options.show === "dividends" && !dividends.checked ? (
              <p className="py-10 text-center text-sm text-mute" role="status">Checking which tokens pay holders…</p>
            ) : feed.length === 0 && search.loading ? null : feed.length === 0 ? (
              <NoMatch options={options} query={query} onReset={() => { setQuery(""); setOptions({ ...DEFAULT_FEED, sort: options.sort }); }} />
            ) : view === "list" ? (
              <TokenTable tokens={feed} sparks={sparks} watchlist={watchlist} onToggleWatch={toggle} onTrade={(address) => onTrade(address, feed.find((t) => t.address === address))} quickBuy={quickAction} />
            ) : (
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
                {feed.map((token, i) => (
                  <TokenCard
                    key={token.address}
                    token={token}
                    spark={sparks[token.address.toLowerCase()]}
                    watched={watchlist.includes(token.address.toLowerCase())}
                    eager={i < EAGER_CARDS}
                    onToggleWatch={() => toggle(token.address)}
                    quickBuy={quickAction}
                  />
                ))}
              </ul>
            )}
            <p className="text-xs leading-relaxed text-mute" data-testid="explore-stats-strip">
              {feedTotalText(tokens.length, tokenCount, volume)} {incomplete ? INCOMPLETE_LIST_TEXT + " " : null}
              Anyone can launch a token here. OKPad does not review them.
            </p>
          </section>
          <div className="grid min-w-0 gap-6 pt-2">
            <LatestTrades trades={tape} tokens={tokens} explorer={explorer} />
            <LaunchSteps empty={false} launchFee={launchFee} onLaunch={onLaunch} />
          </div>
        </>
      ) : !ready ? (
        <CardSkeletons />
      ) : !online ? (
        <div className="rounded-xl border border-line bg-card px-5 py-10 text-center" role="status">
          <h2 className="font-display text-lg font-semibold text-ink">Can&apos;t reach X Layer right now</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-mute">
            The token list could not be loaded. Tokens and balances are not affected. This page tries again every few seconds.
          </p>
          <button type="button" onClick={onRetry} className="mt-4 h-9 rounded-lg border border-line px-4 text-sm font-medium text-ink hover:border-white/25">
            Try again now
          </button>
        </div>
      ) : (
        <LaunchSteps empty launchFee={launchFee} onLaunch={onLaunch} />
      )}
      {quick.request ? (
        <QuickBuyRun
          key={quick.request.id}
          request={quick.request}
          chainKey={chainKey}
          onForm={(warned) => openForm(quick.request!.token, warned)}
          onBusy={quick.setBusy}
          onDone={onDone}
          onClose={quick.close}
        />
      ) : null}
    </div>
  );
}

function NoMatch({ options, query, onReset }: { options: FeedOptions; query: string; onReset: () => void }) {
  const plainWatchlist = options.show === "watch" && !query && options.pair === "all";
  return (
    <div className="rounded-xl border border-line px-5 py-10 text-center">
      <p className="text-sm font-medium text-ink">{plainWatchlist ? "Your watchlist is empty" : "No tokens match"}</p>
      <p className="mt-1 text-sm text-mute">
        {plainWatchlist ? "Use the star on a token to keep it here." : "Try another name, ticker or address, or clear the filters."} <OpenAddress query={query} />
      </p>
      <button type="button" onClick={onReset} className="mt-4 h-9 rounded-lg border border-line px-4 text-sm font-medium text-ink hover:border-white/25">
        Show all tokens
      </button>
    </div>
  );
}

function CardSkeletons() {
  return (
    <div role="status" aria-label="Loading tokens from X Layer" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className={`overflow-hidden rounded-xl border border-line bg-card motion-safe:animate-pulse ${i === 4 ? "hidden xl:block" : ""}`}>
          <div className="aspect-square bg-raised" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-2/3 rounded bg-raised" />
            <div className="h-5 w-1/2 rounded bg-raised" />
          </div>
        </div>
      ))}
    </div>
  );
}
