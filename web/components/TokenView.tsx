"use client";

import { T } from "@/components/T";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "@/components/LocaleLink";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { copyText, useToast } from "@/components/ToastProvider";
import { ShieldIcon } from "@/components/BrandMark";
import { PriceChart } from "@/components/PriceChart";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenComments } from "@/components/TokenComments";
import { useWalletSession } from "@/components/WalletSession";
import { APP_SITE_URL, OK_ADDRESS_ENABLED } from "@/lib/config";
import { CURRENT_SUITE, findSuite } from "@/lib/suites";
import { CreatorHoldings } from "@/components/CreatorHoldings";
import { PairCoinNote } from "@/components/token/PairCoinNote";
import { PhoneBar } from "@/components/token/PhoneBar";
import { TokenFigures } from "@/components/token/TokenFigures";
import { TokenHero } from "@/components/token/TokenHero";
import { TokenTrades } from "@/components/token/TokenTrades";
import { TopHolders } from "@/components/token/TopHolders";
import { TradeFlowBar } from "@/components/token/TradeFlowBar";
import { TokenCopycatWarning } from "@/components/CopycatWarning";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { pillAddr } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import { shouldShowOkAddressSign } from "@/lib/okAddress";
import { poolReserves } from "@/lib/poolReserves";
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
      <T k="TokenView.loadingTheTradePanel" />
    </p>
  );
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Price, trades and holders are read again this often while the page is visible. */
const REFRESH_MS = 20_000;

const TRADE_PANEL_ID = "token-swap-panel";

type TokenViewProps = {
  rawAddress: string;
  initialSnapshot?: TokenSnapshot | null;
};

/** Each token and chain gets an independent view, including its pending reads and cached data. */
export function TokenView(props: TokenViewProps) {
  const { chainKey } = useWalletSession();
  // The server snapshot is always read from mainnet.
  return <TokenViewContent key={chainKey + ":" + props.rawAddress.toLowerCase()} {...props} initialSnapshot={chainKey === "mainnet" ? props.initialSnapshot : null} />;
}

function TokenViewContent({ rawAddress, initialSnapshot = null }: TokenViewProps) {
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
  const [tradeBusy, setTradeBusy] = useState(false);
  const amountRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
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
    if (!needsChain || !address) return;
    let cancelled = false;
    let reading = false;
    const read = async () => {
      const row = latestToken.current;
      if (reading || !row || row.address !== address) return;
      reading = true;
      try {
        const { readMarketFromChain } = await import("@/components/token/chainFallback");
        const next = await readMarketFromChain(chainKey, row);
        if (cancelled) return;
        if (next.holders !== null) setHolders(next.holders);
        setTape(next.tape);
        setPoints(next.points);
      } catch {
        // Keep the last available data while the RPC is unavailable.
      } finally {
        reading = false;
      }
    };
    void read();
    // Limit extra RPC work while the market service is unavailable.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [address, chainKey, needsChain]);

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
  const recentTrades: FlowTrade[] = market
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
  const shareUrl = token ? `${APP_SITE_URL}/token/${token.address}` : "";
  const xShareUrl = token
    ? `https://x.com/intent/tweet?text=${encodeURIComponent(`${token.name} (${token.symbol}) on OKPad · X Layer`)}&url=${encodeURIComponent(shareUrl)}`
    : "";

  async function shareToken() {
    if (!token) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: token.name + " (" + token.symbol + ") on OKPad", url: shareUrl });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    const ok = await copyText(shareUrl);
    toast(ok ? "Link copied" : "Share failed. Copy the page URL from the address bar.");
  }

  function selectTradeSide(next: TradeSide) {
    if (!tradeBusy) setSide(next);
  }

  function focusSwap(next: TradeSide) {
    if (tradeBusy) return;
    selectTradeSide(next);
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
            <h1 className="font-display text-lg font-semibold"><T k="TokenView.invalidAddress" /></h1>
            <p className="mt-2 text-sm text-mute"><T k="TokenView.checkTheTokenLinkAnd" /></p>
          </section>
        ) : !loaded ? (
          <p className="text-sm text-mute"><T k="TokenView.readingToken" /></p>
        ) : impersonation ? (
          <section className="panel rounded-2xl p-4" data-testid="impersonation-notice">
            <h1 className="font-display text-lg font-semibold"><T k="TokenView.unofficialToken" /></h1>
            <p className="mt-2 text-sm text-mute">
              <T k="TokenView.thisTokenIsAFake" />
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
              chainKey={chainKey}
              change24h={priceChange24hPct}
              watched={watched}
              onToggleWatch={() => setWatched(toggleWatchlist(token.address).includes(token.address.toLowerCase()))}
              onShare={() => void shareToken()}
              xShareUrl={xShareUrl}
              onTrade={focusSwap}
              warning={token.brandWarning?.detail ?? null}
            />
            <div className="empty:hidden">
              <TokenCopycatWarning address={token.address} name={token.name} symbol={token.symbol} image={meta?.image} />
            </div>
            <PairCoinNote token={token} />
            {holderDividends ? (
              <p className="rounded-lg border border-line px-3.5 py-2.5 text-sm leading-relaxed text-ink" data-testid="holder-dividend-note">
                <T k="TokenView.holdingPaysYouTheCreator" vars={{ v0: token.symbol }} parts={{
                  t0: <a href="#holder-dividends" className="whitespace-nowrap text-cobalt hover:underline" />,
                }} />
              </p>
            ) : null}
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
                    onSide={selectTradeSide}
                    onBusyChange={setTradeBusy}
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
                <TokenFigures
                  volume24hUsd={volume24hUsd}
                  txns24h={txns24h}
                  partial24h={partial24h}
                  holderCount={market && (market.holderCount > 0 || market.holderCountComplete) ? market.holderCount : null}
                  holderCountComplete={market?.holderCountComplete ?? false}
                  top10Pct={top10Pct}
                  paysHolders={holderDividends}
                  pool={poolReserves(token)}
                />
                <TradeFlowBar trades={recentTrades} updateFailed={marketFailed} onChainFallback={needsChain && tape.length > 0} onRetry={() => readMarket.current()} />
                <TokenTrades trades={recentTrades} symbol={token.symbol} explorer={chain.explorer} loading={marketLoading} />
                <TopHolders holders={displayHolders} top10Pct={top10Pct} loading={marketLoading} />
                {meta?.description ? (
                  <section aria-labelledby="about-heading">
                    <h2 id="about-heading" className="font-display text-sm font-semibold text-ink">
                      <T k="TokenView.fromTheCreator" />
                    </h2>
                    <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">{meta.description}</p>
                  </section>
                ) : null}
                <CreatorHoldings
                  tokenAddress={token.address}
                  quoteSymbol={token.quoteSymbol}
                  quoteDecimals={token.quoteDecimals}
                  explorer={chain.explorer}
                  chainKey={chainKey}
                  symbol={token.symbol}
                />
                <section aria-labelledby="trust-heading">
                  <h2 id="trust-heading" className="font-display text-sm font-semibold text-ink">
                    <T k="TokenView.contractFacts" />
                  </h2>
                  <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-mute">
                    <li className="inline-flex items-center gap-1.5 text-ink">
                      <ShieldIcon />
                      {(token.lpNftTokenId ?? token.positionId) > 0n
                        ? `LP Locked Forever, LP NFT #${(token.lpNftTokenId ?? token.positionId).toString()}`
                        : "LP Locked Forever"}
                    </li>
                    <li><T k="TokenView.noMint" /></li>
                    <li><T k="TokenView.noPause" /></li>
                    <li>{token.extraTaxBps > 0 ? `${token.extraTaxBps / 100}% tax on each buy and sell` : "No tax"}</li>
                    <li>
                      <a
                        className="text-cobalt hover:underline"
                        href={`https://repo.sourcify.dev/196/${suite.factory}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <T k="TokenView.launchedOnOkpad" />
                      </a>
                    </li>
                    <li>
                      <a
                        className="text-cobalt hover:underline"
                        href={explorerAddressUrl(chainKey, suite.lpLocker)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <T k="TokenView.seeTheLockContract" />
                      </a>
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      Pool <span className="tabular text-ink">{pillAddr(token.pool)}</span>
                      <CopyAddressButton address={token.pool} prefix="Pool" label="Copy" />
                    </li>
                  </ul>
                  {token.extraTaxBps > 0 ? (
                    <p className="mt-2 text-[13px] text-ink" data-testid="tax-scope-note">
                      <T k="TokenView.taxOnlyAppliesToTrades" />
                    </p>
                  ) : null}
                  {shouldShowOkAddressSign(token.address, OK_ADDRESS_ENABLED) ? (
                    <p className="mt-2 text-[13px] text-mute" data-testid="ok-address-sign">
                      This address ends in 0C0C, a sign the token was launched on OKPad. The ending is not proof on its own.
                    </p>
                  ) : null}
                  <p className="mt-2 text-[13px] text-mute" data-testid="not-a-review-note">
                    <T k="TokenView.notAReviewOfThis" />
                  </p>
                </section>
                <TokenComments tokenAddress={token.address} />
                <Link href="/" className="text-sm text-cobalt hover:underline">
                  <T k="TokenView.backToExplore" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </main>
      <SiteFooter padded />
      {token ? <PhoneBar panelId={TRADE_PANEL_ID} onTrade={focusSwap} tradeBusy={tradeBusy} /> : null}
    </div>
  );
}
