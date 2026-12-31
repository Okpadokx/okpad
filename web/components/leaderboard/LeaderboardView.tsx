"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "@/components/LocaleLink";
import { useDividendTokens } from "@/components/home/hooks";
import { marketCapText } from "@/components/home/TokenCard";
import { PriceChange } from "@/components/PriceChange";
import { TokenArtwork } from "@/components/TokenArtwork";
import { useWalletSession } from "@/components/WalletSession";
import { CHAINS } from "@/lib/chains";
import { CREATOR_BPS, POOL_FEE, visibleExploreTokens } from "@/lib/config";
import { formatUsdVolume, pillAddr, volumeText } from "@/lib/format";
import { tradeCount } from "@/lib/homeFeed";
import { busiestTokens, creatorEarned, rankCreators, rankTokens, readTraderBoard, type BoardSort, type BoardTrade, type TraderBoard } from "@/lib/leaderboard";
import { parseMetadata } from "@/lib/metadata";
import { readLaunchpadState, type TokenRow } from "@/lib/rpc";
import { INCOMPLETE_LIST_TEXT } from "@/lib/publicList";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";
import { ALL_SUITES } from "@/lib/suites";
import { TOP_TRADERS_EXCLUDED_WALLETS, TOP_TRADERS_SINCE } from "@/lib/topTraders";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

const SORTS: { id: BoardSort; label: string }[] = [
  { id: "volume", label: "Volume" },
  { id: "mcap", label: "Market cap" },
  { id: "change", label: "Price change" },
  { id: "trades", label: "Trades" },
];

const PAGE = 25;
const TRADER_TOKENS = 8;
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";
const quietButton = `h-10 rounded-lg border border-line px-4 text-sm font-semibold text-ink transition-colors hover:border-white/25 ${focus}`;
const share = `${CREATOR_BPS / 100}% of the ${POOL_FEE / 10_000}% pool fee`;

/** Contracts that show up as the buyer or seller of a trade but are not traders. */
const NOT_PEOPLE = new Set(
  [...TOP_TRADERS_EXCLUDED_WALLETS, CHAINS.mainnet.swapRouter02, CHAINS.mainnet.positionManager, ...ALL_SUITES.flatMap((s) => [s.factory, s.feeRouter, s.lpLocker, s.taxRouter])]
    .filter((a): a is `0x${string}` => Boolean(a))
    .map((a) => a.toLowerCase()),
);

export function LeaderboardView() {
  const { t } = useLocale();
  const { chainKey } = useWalletSession();
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** True when one set of OKPad contracts could not be read, so the ranking misses its tokens. */
  const [incomplete, setIncomplete] = useState(false);
  const [sort, setSort] = useState<BoardSort>("volume");
  const [shown, setShown] = useState(PAGE);
  /** Null while loading. */
  const [traders, setTraders] = useState<TraderBoard | null>(null);
  const [traderReads, setTraderReads] = useState(0);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const state = await fetchLaunchSnapshot(chainKey).catch(() => readLaunchpadState(chainKey));
      setTokens(visibleExploreTokens(state.tokens));
      setIncomplete("incomplete" in state ? state.incomplete : Boolean(state.incompleteSuites?.length));
    } catch {
      setFailed(true);
    }
  }, [chainKey]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!tokens) return;
    let cancelled = false;
    setTraders(null);
    const readTrades = async (address: string) => {
      const res = await fetch(`/api/token/${address}/market?chain=${chainKey}`);
      const trades = res.ok ? ((await res.json()) as { trades?: BoardTrade[] }).trades : null;
      if (!trades) throw new Error("Trades could not be read");
      return trades;
    };
    void readTraderBoard(busiestTokens(tokens, TRADER_TOKENS), readTrades, { ignore: NOT_PEOPLE, since: TOP_TRADERS_SINCE, nowSeconds: Math.floor(Date.now() / 1000) }).then((board) => {
      if (!cancelled) setTraders(board);
    });
    return () => {
      cancelled = true;
    };
  }, [tokens, chainKey, traderReads]);

  const ranked = useMemo(() => rankTokens(tokens ?? [], sort), [tokens, sort]);
  const earning = useMemo(() => rankTokens((tokens ?? []).filter((t) => t.volume24hUsd > 0), "volume").slice(0, 30), [tokens]);
  const paysHolders = useDividendTokens(chainKey, earning, earning.length > 0).tokens;
  const creators = useMemo(() => rankCreators(tokens ?? [], paysHolders), [tokens, paysHolders]);

  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
      <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]"><T>Leaderboard</T></h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-mute">
        <T>The busiest tokens, creators and traders on OKPad over the last 24 hours. A high rank means a lot of activity, not that a token is safe.</T>
      </p>
      {tokens && incomplete ? (
        <p role="status" className="mt-3 max-w-2xl text-sm text-ink" data-testid="board-incomplete">{INCOMPLETE_LIST_TEXT}</p>
      ) : null}

      {!tokens && failed ? (
        <Notice title={t("The rankings didn't load")}>
          <p role="alert"><T>OKPad couldn&apos;t read the tokens from X Layer just now.</T></p>
          <button type="button" onClick={() => void load()} className={quietButton + " mt-5"}><T>Try again</T></button>
        </Notice>
      ) : !tokens ? (
        <div className="mt-8" aria-busy="true">
          <p className="sr-only" role="status"><T>Loading the rankings</T></p>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} aria-hidden="true" className="mb-2 h-14 animate-pulse rounded-xl bg-white/[0.04]" />)}
        </div>
      ) : tokens.length === 0 ? (
        <Notice title={t("Nobody is on the board yet")}>
          <p>
            <T>Tokens are ranked here from their first trade, next to the creators who earn the most and the wallets that buy the most. Launch the
            first token and the top spot is yours until someone takes it.</T>
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/?tab=launch" className={`inline-flex h-10 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover ${focus}`}>
              <T>Launch a token</T>
            </Link>
            <Link href="/docs#quick-start" className={quietButton + " inline-flex items-center"}><T>How launching works</T></Link>
          </div>
        </Notice>
      ) : (
        <>
          <section className="mt-7" aria-labelledby="top-tokens">
            <div className="flex flex-wrap items-end justify-between gap-x-6 border-b border-line">
              <h2 id="top-tokens" className="pb-2 font-display text-lg font-semibold text-ink"><T>Top tokens</T></h2>
              <div className="flex flex-wrap gap-x-5" role="group" aria-label={t("Rank tokens by")}>
                {SORTS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={sort === s.id}
                    onClick={() => setSort(s.id)}
                    className={`-mb-px border-b-2 pb-2.5 pt-1.5 text-sm font-medium transition-colors ${focus} ${sort === s.id ? "border-emerald text-ink" : "border-transparent text-mute hover:text-ink"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <TokenBoard tokens={ranked.slice(0, shown)} sort={sort} paysHolders={paysHolders} />
            {ranked.length > shown ? (
              <button type="button" onClick={() => setShown((n) => n + PAGE)} className={quietButton + " mt-4"}>
                <T>Show {v(Math.min(PAGE, ranked.length - shown))} more</T>
              </button>
            ) : null}
            <p className="mt-3 text-xs leading-relaxed text-mute"><T>Creator earned is an estimate: {v(share)} on the last 24 hours of volume.</T></p>
          </section>

          <div className="mt-10 grid gap-x-10 gap-y-10 lg:grid-cols-2">
            <PeopleBoard
              id="top-creators"
              title={t("Top creators")}
              note={t`By ${share} on their tokens, estimated from volume.`}
              empty={t("No creators yet.")}
              rows={creators.map((c) => ({
                address: c.address,
                detail: c.tokens === 1 ? "1 token" : `${c.tokens} tokens`,
                value: c.earnedUsd > 0 ? "~" + formatUsdVolume(c.earnedUsd) : formatUsdVolume(0),
              }))}
            />
            <PeopleBoard
              id="top-traders"
              title={t("Top traders")}
              note={t`By value bought, from the latest trades of the ${TRADER_TOKENS} busiest tokens.`}
              empty={traders?.asked ? t("No buys to rank in the latest trades.") : t("Nobody has bought anything in the last 24 hours.")}
              problem={traders?.failed ? (traders.rows.length > 0 ? t("Some trades didn't load, so wallets can be missing.") : t("The latest trades didn't load.")) : null}
              onRetry={() => setTraderReads((n) => n + 1)}
              rows={traders?.rows.map((t) => ({ address: t.address, detail: t.buys === 1 ? "1 buy" : `${t.buys} buys`, value: formatUsdVolume(t.boughtUsd) })) ?? null}
            />
          </div>
        </>
      )}
    </main>
  );
}

const cell = "px-3 py-3 text-right tabular";
const head = "px-3 py-2 text-right font-normal";

function TokenBoard({ tokens, sort, paysHolders }: { tokens: TokenRow[]; sort: BoardSort; paysHolders: ReadonlySet<string> }) {
  const strong = (id: BoardSort) => (sort === id ? " font-semibold text-ink" : " text-ink/80");
  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-line bg-card">
      <table className="w-full table-fixed text-sm md:table-auto">
        <thead className="border-b border-line text-xs text-mute">
          <tr>
            <th scope="col" className="w-11 py-2 pl-3 text-left font-normal sm:w-14">
              <span aria-hidden="true">#</span>
              <span className="sr-only"><T>Rank</T></span>
            </th>
            <th scope="col" className="px-2 py-2 text-left font-normal"><T>Token</T></th>
            <th scope="col" className={head + " hidden md:table-cell"}><T>Market cap</T></th>
            <th scope="col" className={head + " w-[34%] md:hidden"}>{SORTS.find((s) => s.id === sort)!.label}</th>
            <th scope="col" className={head + " hidden md:table-cell"}>24h</th>
            <th scope="col" className={head + " hidden md:table-cell"}><T>24h volume</T></th>
            <th scope="col" className={head + " hidden lg:table-cell"}><T>24h trades</T></th>
            <th scope="col" className={head + " hidden md:table-cell"}><T>Creator earned, 24h</T></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {tokens.map((token, i) => {
            const earned = creatorEarned(token);
            const toHolders = paysHolders.has(token.address.toLowerCase());
            return (
              <tr key={token.address} data-testid="board-token" className="relative hover:bg-white/[0.025]">
                <td className={`py-3 pl-3 font-display ${i < 3 ? "text-xl font-semibold text-ink" : "text-sm text-mute"}`}>{i + 1}</td>
                <td className="px-2 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} className={`shrink-0 rounded-lg ${i < 3 ? "w-12" : "w-10"}`} />
                    <div className="min-w-0">
                      {/* The link covers the row, so the whole line can be tapped. */}
                      <Link href={`/token/${token.address}`} className={`block truncate rounded font-medium text-ink after:absolute after:inset-0 md:max-w-[240px] ${focus}`}>
                        {token.name} <span className="font-normal text-mute">{token.symbol}</span>
                      </Link>
                      <div className="mt-0.5 truncate text-xs text-mute">by {pillAddr(token.creator)}</div>
                    </div>
                  </div>
                </td>
                <td className={cell + " hidden md:table-cell" + strong("mcap")}>{marketCapText(token)}</td>
                <td className={cell + " font-semibold text-ink md:hidden"}>
                  {sort === "mcap" ? marketCapText(token) : sort === "trades" ? tradeCount(token) : sort === "change" ? <Change value={token.priceChange24hPct} /> : volumeText(token.volume24hUsd, tradeCount(token))}
                  <span className="mt-0.5 block truncate text-xs font-normal text-mute">
                    {sort === "mcap" ? <Change value={token.priceChange24hPct} /> : <><T>{v(marketCapText(token))} cap</T></>}
                  </span>
                </td>
                <td className={cell + " hidden md:table-cell"}><Change value={token.priceChange24hPct} /></td>
                <td className={cell + " hidden md:table-cell" + strong("volume")}>{volumeText(token.volume24hUsd, tradeCount(token))}</td>
                <td className={cell + " hidden lg:table-cell" + strong("trades")}>{tradeCount(token)}</td>
                <td className={cell + " hidden text-ink/80 md:table-cell"}>
                  {toHolders ? <span className="font-sans text-mute"><T>Goes to holders</T></span> : earned > 0 ? "~" + formatUsdVolume(earned) : formatUsdVolume(0)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Change({ value }: { value: number | null }) {
  return value === null || !Number.isFinite(value) ? <span className="font-sans font-normal text-mute"><T>New</T></span> : <PriceChange value={value} />;
}

function PeopleBoard({ id, title, note, empty, rows, problem = null, onRetry }: {
  id: string;
  title: string;
  note: string;
  empty: string;
  /** Null while loading. */
  rows: { address: string; detail: string; value: string }[] | null;
  /** Said instead of `empty`, or next to the rows, when something could not be read. */
  problem?: string | null;
  onRetry?: () => void;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="font-display text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-mute">{note}</p>
      {rows === null ? (
        <p role="status" className="mt-4 text-sm text-mute"><T>Loading trades.</T></p>
      ) : rows.length === 0 ? (
        problem ? null : <p className="mt-4 text-sm text-ink">{empty}</p>
      ) : (
        <ol className="mt-3 divide-y divide-white/[0.06] border-y border-white/[0.06]">
          {rows.map((row, i) => (
            <li key={row.address} className="flex items-center gap-3 py-2.5 text-sm">
              <span className={`w-7 shrink-0 font-display ${i < 3 ? "text-base font-semibold text-ink" : "text-mute"}`}>{i + 1}</span>
              <Link href={`/profile/${row.address}`} className={`tabular min-w-0 truncate rounded text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60 ${focus}`}>
                {pillAddr(row.address)}
              </Link>
              <span className="ml-auto shrink-0 text-mute">{row.detail}</span>
              <span className="tabular min-w-[5.5rem] shrink-0 text-right font-semibold text-ink">{row.value}</span>
            </li>
          ))}
        </ol>
      )}
      {rows !== null && problem ? (
        <p role="status" className="mt-4 text-sm text-ink">
          {problem}{" "}
          <button type="button" onClick={onRetry} className={`rounded underline decoration-white/20 underline-offset-4 hover:decoration-white/60 ${focus}`}>
            <T>Try again</T>
          </button>
        </p>
      ) : null}
    </section>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7 rounded-xl border border-line bg-card p-5 sm:p-7" data-testid="leaderboard-notice">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-1.5 max-w-prose text-sm leading-relaxed text-mute">{children}</div>
    </section>
  );
}
