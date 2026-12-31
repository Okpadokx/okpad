"use client";

import { useMemo, useState } from "react";
import Link from "@/components/LocaleLink";
import type { Address } from "viem";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { marketCapText } from "@/components/home/TokenCard";
import { TradePanel } from "@/components/token/TradePanel";
import type { ChainKey } from "@/lib/chains";
import { DEFAULT_FEED, selectFeed } from "@/lib/homeFeed";
import { tokenPriceText } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";
import type { TradeSide } from "@/lib/tradeChecks";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const MAX_ROWS = 40;
const NO_SETS = { watchlist: [], dividends: new Set<string>() };

/** Quick swap: pick a token, trade it, move on. Charts and holders stay on the token page. */
export function TradeTab({
  token,
  tokens,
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
  chainKey: ChainKey;
  ready: boolean;
  /** False when the last read could not reach X Layer. */
  online: boolean;
  onSelect: (address: Address) => void;
  onDone: () => void;
  onLaunch: () => void;
  onRetry: () => void;
}) {
  const { tx } = useLocale();
  const [side, setSide] = useState<TradeSide>("buy");
  const [query, setQuery] = useState("");
  /** Phones show the list only while someone is choosing. */
  const [choosing, setChoosing] = useState(false);
  const rows = useMemo(() => selectFeed(tokens, DEFAULT_FEED, query, NO_SETS).slice(0, MAX_ROWS), [tokens, query]);

  const picker = {
    rows,
    query,
    setQuery,
    selected: token?.address ?? "",
    onPick: (address: Address) => {
      onSelect(address);
      setChoosing(false);
    },
  };

  if (!token) return <NoTokens ready={ready} online={online} onLaunch={onLaunch} onRetry={onRetry} />;

  return (
    <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] items-start gap-6 pt-1 sm:pt-4 md:grid-cols-[minmax(0,1fr)_380px] md:gap-8">
      <section aria-label={tx(en.home_TokenTable.trade)} className="panel min-w-0 rounded-2xl p-4 md:col-start-2 md:row-start-1">
        <div className="mb-4 flex items-center gap-3">
          <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} eager className="w-12 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-base font-semibold text-ink">
              {token.name} <span className="text-mute">{token.symbol}</span>
            </h1>
            <p className="truncate text-[13px] text-mute"><T k="token_TradeTab.marketCapEach" vars={{ v0: marketCapText(token), v1: tx(tokenPriceText(token)) }} parts={{ t0: <span className="tabular text-ink">{marketCapText(token)}</span>, t1: <span className="tabular">{tx(tokenPriceText(token))}</span> }} /></p>
          </div>
          <button
            type="button"
            aria-expanded={choosing}
            aria-controls="trade-token-list"
            className="tap shrink-0 rounded-lg border border-line px-3 text-[13px] text-ink hover:border-white/25 md:hidden"
            onClick={() => setChoosing((open) => !open)}
          >
            {choosing ? tx(en.CommandJump.close) : tx(en.ArtworkField.change)}
          </button>
        </div>
        <div id="trade-token-list" className={choosing ? "mb-4 md:hidden" : "hidden"}>
          {choosing ? <TokenPicker {...picker} /> : null}
        </div>
        <TradePanel token={token} chainKey={chainKey} side={side} onSide={setSide} onDone={onDone} />
        <p className="mt-4 text-[13px]">
          <Link href={`/token/${token.address}`} className="text-cobalt hover:underline"><T k="token_TradeTab.chartHoldersAndTradesFor" vars={{ v0: token.symbol }} /></Link>
        </p>
      </section>
      <section aria-label={tx(en.home_HomeView.tokens)} className="hidden min-w-0 md:col-start-1 md:row-start-1 md:block">
        <TokenPicker {...picker} />
      </section>
    </div>
  );
}

function TokenPicker({
  rows,
  query,
  setQuery,
  selected,
  onPick,
}: {
  rows: TokenRow[];
  query: string;
  setQuery: (value: string) => void;
  selected: string;
  onPick: (address: Address) => void;
}) {
  const { tx } = useLocale();
  return (
    <>
      <input
        type="search"
        aria-label={tx(en.token_TradeTab.searchTokensToTrade)}
        autoComplete="off"
        spellCheck={false}
        placeholder={tx(en.home_FeedToolbar.nameTickerOrAddress)}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="tap w-full rounded-lg border border-white/15 px-3 text-sm text-ink"
      />
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-mute" role="status"><T k="token_TradeTab.noTokenMatchesLdquoRdquo" vars={{ v0: query.trim() }} /></p>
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
      <p className="min-h-[430px] pt-6 text-sm text-mute" role="status"><T k="token_TradeTab.loadingTokens" /></p>
    );
  }
  const action = "tap rounded-lg px-4 text-sm font-semibold";
  return (
    <section className="max-w-xl pt-4 sm:pt-8" data-testid="trade-empty">
      {online ? (
        <>
          <h1 className="font-display text-[22px] font-semibold leading-tight text-ink sm:text-[28px]"><T k="token_TradeTab.thereIsNothingToTrade" /></h1>
          <p className="mt-2 text-[15px] leading-relaxed text-mute"><T k="token_TradeTab.everyTokenLaunchedOnOkpad" /></p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className={action + " bg-cta text-cta-ink hover:bg-cta-hover"} onClick={onLaunch}><T k="NotFoundPage.launchAToken" /></button>
            <Link href="/docs" className={action + " inline-flex items-center border border-line text-ink hover:border-white/25"}><T k="ReferralsPanel.howItWorks" /></Link>
          </div>
        </>
      ) : (
        <>
          <h1 className="font-display text-[22px] font-semibold leading-tight text-ink sm:text-[28px]"><T k="token_TradeTab.tokensCanTBeLoaded" /></h1>
          <p className="mt-2 text-[15px] leading-relaxed text-mute"><T k="token_TradeTab.xLayerIsnTAnswering" /></p>
          <button type="button" className={action + " mt-5 border border-line text-ink hover:border-white/25"} onClick={onRetry}><T k="analytics_AnalyticsView.tryAgain" /></button>
        </>
      )}
    </section>
  );
}
