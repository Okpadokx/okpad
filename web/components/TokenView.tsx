"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { PriceChart } from "@/components/PriceChart";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenAbout } from "@/components/token/TokenAbout";
import { TokenComments } from "@/components/TokenComments";
import { useWalletSession } from "@/components/WalletSession";
import { CURRENT_SUITE, findSuite } from "@/lib/suites";
import { PairCoinNote } from "@/components/token/PairCoinNote";
import { PhoneBar } from "@/components/token/PhoneBar";
import { TokenHero } from "@/components/token/TokenHero";
import { TokenTrades } from "@/components/token/TokenTrades";
import { TopHolders } from "@/components/token/TopHolders";
import { TokenCopycatWarning } from "@/components/CopycatWarning";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { parseMetadata } from "@/lib/metadata";
import type { SwapPoint, TokenRow, TradeTapeItem } from "@/lib/rpc";
import { fetchTokenSnapshot } from "@/lib/snapshotClient";
import { tokenFromJson, type TokenSnapshot } from "@/lib/snapshotCodec";
import type { TradeSide } from "@/lib/tradeChecks";
import { readWatchlist, toggleWatchlist } from "@/lib/watchlist";
import type { Timeframe, TokenMarketPayload } from "@/lib/marketData";
import { flowTradeFromSwap, seenIn24h, type FlowTrade } from "@/lib/tradeFlow";

// These carry the code that talks to wallets and contracts, so they load beside the page, not before it.
const TradePanel = dynamic(() => import("@/components/token/TradePanel").then((m) => m.TradePanel), { loading: () => <TradePanelSpace /> });
const HolderDividendsPanel = dynamic(() => import("@/components/HolderDividendsPanel").then((m) => m.HolderDividendsPanel));

/** Holds the panel's place, so nothing below it moves when it arrives. */
function TradePanelSpace() {
  return (
    <p className="min-h-[430px] text-sm text-mute" role="status">
      Loading the trade panel…
    </p>
  );
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Price, trades and holders are read again this often while the page is visible. */
const REFRESH_MS = 20_000;

const TRADE_PANEL_ID = "token-swap-panel";

export function TokenView({
  rawAddress,
  initialSnapshot = null,
}: {
  rawAddress: string;
  initialSnapshot?: TokenSnapshot | null;
}) {
  const wallet = useWalletSession();
  const valid = ADDRESS.test(rawAddress);
  const bootToken = initialSnapshot?.token ? tokenFromJson(initialSnapshot.token) : null;
  const [token, setToken] = useState<TokenRow | null>(bootToken);
  const [loaded, setLoaded] = useState(Boolean(initialSnapshot) || !valid);
  const [deployed, setDeployed] = useState(initialSnapshot?.deployed ?? false);
  const [impersonation, setImpersonation] = useState(initialSnapshot?.impersonation === true);
  const [holders, setHolders] = useState<{ address: string; balance: bigint }[]>([]);
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [side, setSide] = useState<TradeSide>("buy");
  const amountRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState("");
  const [points, setPoints] = useState<SwapPoint[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [market, setMarket] = useState<TokenMarketPayload | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [watched, setWatched] = useState(false);
  const [holderDividends, setHolderDividends] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [marketFailed, setMarketFailed] = useState(false);
  const { chainKey } = wallet;
  const chain = CHAINS[chainKey];
  const suite = findSuite(token?.factory) ?? CURRENT_SUITE;
  const address = token?.address;

  const readToken = useCallback(async () => {
    try {
      const snapshot = await fetchTokenSnapshot(chainKey, rawAddress);
      return { found: snapshot.token, deployed: snapshot.deployed, impersonation: snapshot.impersonation };
    } catch {
      const { readTokenFromChain } = await import("@/components/token/chainFallback");
      return readTokenFromChain(chainKey, rawAddress);
    }
  }, [chainKey, rawAddress]);

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    let hasToken = Boolean(initialSnapshot?.token);
    const load = async () => {
      try {
        const next = await readToken();
        if (cancelled) return;
        // A later read that comes back empty is a failed read, not a token that vanished.
        if (next.found || !hasToken) setToken(next.found);
        if (next.found) hasToken = true;
        setImpersonation(next.impersonation);
        if (next.impersonation) setToken(null);
        setDeployed(next.deployed);
        setLookupFailed(false);
      } catch {
        if (!cancelled && !hasToken) setLookupFailed(true);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [initialSnapshot, readToken, valid]);

  // Whether this token pays its holders never changes, so it is read once.
  const latestToken = useRef(token);
  latestToken.current = token;
  useEffect(() => {
    if (!address || !latestToken.current) return;
    let cancelled = false;
    const row = latestToken.current;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      void import("@/lib/dividends")
        .then(({ resolveDividendPool }) => resolveDividendPool(chainKey, row))
        .then((resolved) => {
          if (!cancelled) setHolderDividends(resolved.enabled);
        })
        .catch(() => {
          if (!cancelled) retry = setTimeout(read, REFRESH_MS);
        });
    read();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [address, chainKey]);

  useEffect(() => {
    if (!valid) return;
    setWatched(readWatchlist().includes(rawAddress.toLowerCase()));
  }, [rawAddress, valid]);

  const readMarket = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    const load = () =>
      fetch(`/api/token/${address}/market?chain=${chainKey}&timeframe=${timeframe}`, { signal: AbortSignal.timeout(15_000) })
        .then((res) => {
          if (!res.ok) throw new Error("market unavailable");
          return res.json() as Promise<TokenMarketPayload>;
        })
        .then((payload) => {
          if (cancelled) return;
          setMarket(payload);
          setMarketFailed(false);
        })
        .catch(() => {
          if (!cancelled) setMarketFailed(true);
        })
        .finally(() => {
          if (!cancelled) setMarketLoading(false);
        });
    readMarket.current = () => void load();
    // Only the first read says "Loading". Later ones swap the numbers in place.
    setMarketLoading(true);
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [address, chainKey, timeframe]);

  // OKPad's own market data is down: read holders and trades from X Layer in the browser instead.
  const needsChain = marketFailed && !market;
  useEffect(() => {
    if (!needsChain || !latestToken.current) return;
    let cancelled = false;
    void import("@/components/token/chainFallback")
      .then(({ readMarketFromChain }) => readMarketFromChain(chainKey, latestToken.current as TokenRow))
      .then((next) => {
        if (cancelled) return;
        setHolders(next.holders);
        setTape(next.tape);
        setPoints(next.points);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [chainKey, needsChain]);

  const displayHolders = market && market.holders.length > 0
    ? market.holders
    : holders.map((h) => ({
        address: h.address,
        balance: h.balance.toString(),
        pct: token && token.totalSupply > 0n ? Number((h.balance * 10_000n) / token.totalSupply) / 100 : 0,
        label: null,
      }));

  const top10Pct = (() => {
    if (market && market.holders.length > 0) return market.top10Pct.toFixed(2);
    if (!token || token.totalSupply === 0n || holders.length === 0) return "0";
    const excluded = new Set(
      [token.pool, suite.lpLocker, "0x000000000000000000000000000000000000dEaD", "0x0000000000000000000000000000000000000000"].map((a) => a.toLowerCase()),
    );
    const top = holders
      .filter((holder) => !excluded.has(holder.address.toLowerCase()))
      .slice(0, 10)
      .reduce((sum, holder) => sum + holder.balance, 0n);
    const bps = (top * 10_000n) / token.totalSupply;
    return (Number(bps) / 100).toFixed(2);
  })();

  const reportedVolume = market?.stats?.volume24hUsd ?? token?.volume24hUsd ?? 0;
  const priceChange24hPct = market?.stats?.priceChange24hPct ?? token?.priceChange24hPct ?? null;
  const reportedTxns = market?.stats?.txns24h ?? token?.txns24h ?? { buys: 0, sells: 0 };
  // Until market data arrives, list the swaps this page read from chain itself.
  const recentTrades: FlowTrade[] = market?.trades.length
    ? market.trades
    : token
      ? tape.map((swap) => flowTradeFromSwap(swap, token))
      : [];
  // The day's totals come from an outside service that doesn't know new pools yet. Trades listed right below
  // must never sit under "$0 traded", so then the totals count what was found, marked with a plus.
  const seen = seenIn24h(recentTrades, Date.now() / 1000);
  const partial24h = seen.buys + seen.sells > reportedTxns.buys + reportedTxns.sells;
  const txns24h = partial24h ? { buys: seen.buys, sells: seen.sells } : reportedTxns;
  const volume24hUsd = partial24h ? Math.max(seen.usd ?? 0, reportedVolume) : reportedVolume;
  const meta = token ? parseMetadata(token.metadataURI) : null;
  function focusSwap(next: TradeSide) {
    setSide(next);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(TRADE_PANEL_ID)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    window.setTimeout(
      () => {
        amountRef.current?.focus({ preventScroll: true });
      },
      reduceMotion ? 0 : 420,
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="Token" phoneBar={Boolean(token)} />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-4 sm:py-6">
        {!valid ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Invalid address</h1>
            <p className="mt-2 text-sm text-mute">Check the token link and try again.</p>
          </section>
        ) : !loaded ? (
          <p className="text-sm text-mute">Reading token.</p>
        ) : impersonation ? (
          <section className="panel rounded-2xl p-4" data-testid="impersonation-notice">
            <h1 className="font-display text-lg font-semibold">Unofficial token</h1>
            <p className="mt-2 text-sm text-mute">
              This token is a fake, unofficial token. It is not created or endorsed by OKPad, and OKPad has no official token.
            </p>
            <p className="mt-2 text-sm text-mute">
              It is hidden from OKPad lists and search. Its address is{" "}
              <a className="text-cobalt hover:underline" href={explorerAddressUrl(wallet.chainKey, rawAddress)} target="_blank" rel="noopener noreferrer">
                {rawAddress}
              </a>
              .
            </p>
          </section>
        ) : !token ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">{lookupFailed ? "Token unavailable right now" : "Token not found"}</h1>
            <p className="mt-2 text-sm text-mute">
              {lookupFailed ? "We couldn't reach X Layer to check this token. This page tries again by itself, or you can reload it." : deployed ? "No token with this address was launched on OKPad. Check the address, or look for it on Explore." : "OKPad could not be read right now. Reload the page in a moment."}
            </p>
          </section>
        ) : (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 sm:gap-6">
            <TokenHero
              token={token}
              meta={meta}
              change24h={priceChange24hPct}
              watched={watched}
              onToggleWatch={() => setWatched(toggleWatchlist(token.address).includes(token.address.toLowerCase()))}
              onTrade={focusSwap}
              warning={token.brandWarning?.detail ?? null}
            />
            <div className="empty:hidden">
              <TokenCopycatWarning address={token.address} name={token.name} symbol={token.symbol} image={meta?.image} />
            </div>
            <PairCoinNote token={token} />
            <PriceChart
              candles={market?.ohlcv ?? []}
              points={points}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              loading={marketLoading}
              quoteSymbol={token.quoteSymbol}
            />
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
              <div className="grid min-w-0 gap-6 lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1">
                <section id={TRADE_PANEL_ID} aria-label="Trade" className="panel scroll-mt-28 rounded-2xl p-4">
                  <TradePanel
                    token={token}
                    chainKey={chainKey}
                    side={side}
                    onSide={setSide}
                    amountRef={amountRef}
                    onDone={() => {
                      readMarket.current();
                      void readToken().then((next) => next.found && setToken(next.found)).catch(() => undefined);
                    }}
                  />
                </section>
                {holderDividends ? (
                  <div id="holder-dividends" className="scroll-mt-28">
                    <HolderDividendsPanel token={token} onStatus={setStatus} />
                    {status ? (
                      <p className="mt-2 text-sm text-mute" role="status">
                        {status}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="grid min-w-0 gap-7 lg:col-start-1 lg:row-start-1">
                <TokenAbout token={token} meta={meta} volume24hUsd={volume24hUsd} paysHolders={holderDividends} />
                <TokenTrades trades={recentTrades} symbol={token.symbol} explorer={chain.explorer} loading={marketLoading} />
                <TopHolders holders={displayHolders} top10Pct={top10Pct} loading={marketLoading} />
                <TokenComments tokenAddress={token.address} />
                <Link href="/" className="text-sm text-cobalt hover:underline">
                  Back to Explore
                </Link>
              </div>
            </div>
          </div>
        )}
      </main>
      <SiteFooter padded />
      {token ? <PhoneBar panelId={TRADE_PANEL_ID} onTrade={focusSwap} /> : null}
    </div>
  );
}
