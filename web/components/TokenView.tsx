"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatEther, isAddress, parseUnits, type Address } from "viem";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { copyText, useToast } from "@/components/ToastProvider";
import { ShieldIcon } from "@/components/BrandMark";
import { PriceChart } from "@/components/PriceChart";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { HolderDividendsPanel } from "@/components/HolderDividendsPanel";
import { TokenComments } from "@/components/TokenComments";
import { useWalletSession } from "@/components/WalletSession";
import { TradeFeedbackBanner, type TradeFeedback } from "@/components/TradeFeedbackBanner";
import { plainActionError } from "@/lib/formErrors";
import { APP_SITE_URL, isHiddenExploreToken } from "@/lib/config";
import { CURRENT_SUITE, findSuite } from "@/lib/suites";
import { CreatorHoldings } from "@/components/CreatorHoldings";
import { PhoneBar } from "@/components/token/PhoneBar";
import { TokenFigures } from "@/components/token/TokenFigures";
import { TokenHero } from "@/components/token/TokenHero";
import { TokenTrades } from "@/components/token/TokenTrades";
import { TopHolders } from "@/components/token/TopHolders";
import { TradeFlowBar } from "@/components/token/TradeFlowBar";
import { TokenCopycatWarning } from "@/components/CopycatWarning";
import { CHAINS } from "@/lib/chains";
import { formatQuote, formatTokens, parseTradeAmount, pillAddr } from "@/lib/format";
import { poolReserves } from "@/lib/poolReserves";
import { quoteKind } from "@/lib/quotes";
import {
  computeMinAmountOut,
  computePriceImpactBps,
  executeTrade,
  HIGH_PRICE_IMPACT_BPS,
  MAX_SLIPPAGE_PCT,
  MIN_SLIPPAGE_PCT,
  parseSlippageBps,
  quoteTrade,
  readHopSpotQuotePerOkb,
  readPoolSpotPrice,
  taxedHopBlockedMessage,
} from "@/lib/trade";
import { isTelegramLink, isXLink, parseMetadata } from "@/lib/metadata";
import { erc20Abi } from "@/lib/abi";
import {
  getPublicClient,
  priceFromSwap,
  readHolders,
  readLaunchpadState,
  readSwapHistory,
  readTradeTape,
  type SwapPoint,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { assertSelectedChain, ensureSelectedChain, hasInjectedWallet, readChainId, walletErrorMessage } from "@/lib/wallet";
import { fetchTokenSnapshot } from "@/lib/snapshotClient";
import { tokenFromJson, type TokenSnapshot } from "@/lib/snapshotCodec";
import { resolveDividendPool } from "@/lib/dividends";
import { attachUsdPrices } from "@/lib/prices";
import { readWatchlist, toggleWatchlist } from "@/lib/watchlist";
import type { Timeframe, TokenMarketPayload } from "@/lib/marketData";
import { flowTradeFromSwap, type FlowTrade } from "@/lib/tradeFlow";

const TRADE_PANEL_ID = "token-swap-panel";

export function TokenView({
  rawAddress,
  initialSnapshot = null,
}: {
  rawAddress: string;
  initialSnapshot?: TokenSnapshot | null;
}) {
  const wallet = useWalletSession();
  const valid = isAddress(rawAddress);
  const bootToken = initialSnapshot?.token ? tokenFromJson(initialSnapshot.token) : null;
  const [token, setToken] = useState<TokenRow | null>(bootToken);
  const [loaded, setLoaded] = useState(Boolean(initialSnapshot) || !valid);
  const [deployed, setDeployed] = useState(initialSnapshot?.deployed ?? false);
  const [holders, setHolders] = useState<{ address: Address; balance: bigint }[]>([]);
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [payWithOkb, setPayWithOkb] = useState(true);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("0.1");
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [slippage, setSlippage] = useState("1");
  const [quote, setQuote] = useState(0n);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [hopQuotePerOkb, setHopQuotePerOkb] = useState<bigint | null>(null);
  const [poolSpot, setPoolSpot] = useState<{ sqrtPriceX96: bigint; tokenIsToken0: boolean } | null>(null);
  const [tokenBalance, setTokenBalance] = useState(0n);
  const swapAmountRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<TradeFeedback | null>(null);
  const [points, setPoints] = useState<SwapPoint[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [market, setMarket] = useState<TokenMarketPayload | null>(null);
  const [marketLoading, setMarketLoading] = useState(false);
  const [watched, setWatched] = useState(false);
  const [holderDividends, setHolderDividends] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const chain = CHAINS[wallet.chainKey];
  const suite = findSuite(token?.factory) ?? CURRENT_SUITE;

  useEffect(() => {
    if (!valid) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let found: TokenRow | null = null;
        let deployedNow = false;
        try {
          const snapshot = await fetchTokenSnapshot(wallet.chainKey, rawAddress);
          found = snapshot.token;
          deployedNow = snapshot.deployed;
        } catch {
          const state = await readLaunchpadState(wallet.chainKey);
          deployedNow = state.deployed;
          const priced = await attachUsdPrices(wallet.chainKey, state.tokens);
          found = isHiddenExploreToken(rawAddress)
            ? null
            : priced.find((row) => row.address.toLowerCase() === rawAddress.toLowerCase()) || null;
          if (!found && !isHiddenExploreToken(rawAddress) && state.incompleteSuites?.length) {
            throw new Error("Token list is incomplete right now.");
          }
        }
        if (cancelled) return;
        setLookupFailed(false);
        setDeployed(deployedNow);
        setToken(found);
        setLoaded(true);
        if (found) {
          const loadedToken = found;
          window.setTimeout(() => {
            if (cancelled) return;
            resolveDividendPool(wallet.chainKey, loadedToken)
              .then((resolved) => {
                if (!cancelled) setHolderDividends(resolved.enabled);
              })
              .catch(() => {
                if (!cancelled) setHolderDividends(false);
              });
            void Promise.all([
              readHolders(wallet.chainKey, loadedToken.address).catch(() => []),
              readTradeTape(wallet.chainKey, [loadedToken]).catch(() => []),
              readSwapHistory(wallet.chainKey, [loadedToken]).catch(() => []),
            ]).then(([nextHolders, trades, history]) => {
              if (cancelled) return;
              setHolders(nextHolders);
              setTape(trades);
              setPoints(
                history.map((swap) => ({
                  token: loadedToken.address,
                  timestamp: swap.timestamp || 0,
                  blockNumber: swap.blockNumber,
                  price: priceFromSwap(loadedToken, swap),
                  okb: swap.okb,
                })),
              );
            });
          }, 0);
        }
      } catch {
        if (!cancelled) {
          setLookupFailed(true);
          setStatus("Could not read this token from the current network.");
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rawAddress, valid, wallet.chainKey]);

  useEffect(() => {
    if (!valid) return;
    setWatched(readWatchlist().includes(rawAddress.toLowerCase()));
  }, [rawAddress, valid]);

  useEffect(() => {
    if (!valid || !token) return;
    let cancelled = false;
    setMarketLoading(true);
    fetch(`/api/token/${token.address}/market?chain=${wallet.chainKey}&timeframe=${timeframe}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: TokenMarketPayload | null) => {
        if (!cancelled && payload) setMarket(payload);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setMarketLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [valid, token, wallet.chainKey, timeframe]);

  useEffect(() => {
    if (!token || !wallet.account) {
      setTokenBalance(0n);
      return;
    }
    getPublicClient(wallet.chainKey)
      .readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet.account] })
      .then((bal) => setTokenBalance(bal as bigint))
      .catch(() => setTokenBalance(0n));
  }, [token, wallet.account, wallet.chainKey]);

  const isNonOkb = Boolean(token && quoteKind(token.quote) !== "okb");
  const hopDisabledForTax = Boolean(token && isNonOkb && token.extraTaxBps > 0);
  const effectivePayWithOkb = hopDisabledForTax ? false : payWithOkb;
  const useHop = Boolean(effectivePayWithOkb && isNonOkb);

  // Full-precision pool spot price (slot0 sqrtPriceX96) for price impact on direct and OKB multi-hop routes.
  useEffect(() => {
    if (!token) {
      setPoolSpot(null);
      return;
    }
    let cancelled = false;
    const refresh = () =>
      readPoolSpotPrice(wallet.chainKey, token.pool, token.address)
        .then((spot) => {
          if (!cancelled) setPoolSpot(spot);
        })
        .catch(() => {
          if (!cancelled) setPoolSpot(null);
        });
    void refresh();
    const timer = setInterval(refresh, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, wallet.chainKey]);

  // Spot rate of the OKB <-> quote leg(s), so price impact can be shown on the OKB multi-hop route.
  useEffect(() => {
    if (!token || !useHop) {
      setHopQuotePerOkb(null);
      return;
    }
    let cancelled = false;
    const refresh = () =>
      readHopSpotQuotePerOkb(wallet.chainKey, token.quote)
        .then((rate) => {
          if (!cancelled) setHopQuotePerOkb(rate);
        })
        .catch(() => {
          if (!cancelled) setHopQuotePerOkb(null);
        });
    void refresh();
    const timer = setInterval(refresh, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, useHop, wallet.chainKey]);

  useEffect(() => {
    if (hopDisabledForTax && payWithOkb) {
      setPayWithOkb(false);
    }
  }, [hopDisabledForTax, payWithOkb]);

  const inputDecimals =
    side === "buy" && token && !effectivePayWithOkb && quoteKind(token.quote) !== "okb"
      ? token.quoteDecimals
      : 18;

  useEffect(() => {
    if (!token || !chain.wokb) {
      setQuote(0n);
      setQuoteError(null);
      return;
    }
    let amountWei = 0n;
    try {
      const cleaned = amount.trim();
      amountWei = cleaned ? parseTradeAmount(cleaned, side, inputDecimals) : 0n;
    } catch {
      setQuote(0n);
      setQuoteError(null);
      return;
    }
    if (amountWei <= 0n) {
      setQuote(0n);
      setQuoteError(null);
      return;
    }
    let cancelled = false;
    setQuoteError(null);
    quoteTrade({
      chainKey: wallet.chainKey,
      token: token.address,
      factory: token.factory,
      quote: token.quote,
      extraTaxBps: token.extraTaxBps,
      side,
      payWithOkb: effectivePayWithOkb,
      amountIn: amountWei,
    })
      .then((q) => {
        if (cancelled) return;
        setQuote(q);
        setQuoteError(q > 0n ? null : "Live quote unavailable for this amount.");
      })
      .catch((err) => {
        if (cancelled) return;
        setQuote(0n);
        setQuoteError(plainActionError(err, "Unable to fetch live quote. Try again before trading."));
      });
    return () => {
      cancelled = true;
    };
  }, [amount, side, token, chain.wokb, wallet.chainKey, effectivePayWithOkb, inputDecimals]);

  async function trade() {
    if (submitting) return;
    if (!deployed || !token) {
      const msg = "Market is still loading. Try again in a moment.";
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
      return;
    }
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      const noExtension = wallet.authMode === "injected" && !hasInjectedWallet(wallet.detected);
      const msg = noExtension
        ? "No wallet extension detected. Install or open OKX Wallet or MetaMask to trade."
        : "Connect a wallet to complete your trade.";
      setFeedback({ tone: noExtension ? "error" : "info", message: msg, needsWalletInstall: noExtension });
      setStatus(msg);
      wallet.openLogin();
      return;
    }
    if (!chain.wokb || !chain.swapRouter02) {
      const msg = "Trading is available on X Layer Mainnet 196.";
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
      return;
    }

    let amountWei = 0n;
    try {
      const cleaned = amount.trim();
      if (!cleaned) throw new Error("Enter an amount greater than 0.");
      amountWei = parseTradeAmount(cleaned, side, inputDecimals);
      if (amountWei <= 0n) throw new Error("Enter an amount greater than 0.");
    } catch {
      const msg = "Enter an amount greater than 0.";
      setAmountInvalid(true);
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
      return;
    }

    const slipBps = parseSlippageBps(slippage);
    if (slipBps === null) {
      const msg = `Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`;
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
      return;
    }

    setSubmitting(true);
    setFeedback({ tone: "info", message: "Checking network…" });
    try {
      const currentChain = await readChainId(wallet.provider).catch(() => null);
      if (currentChain !== chain.id) {
        setFeedback({ tone: "info", message: `Switching wallet to ${chain.name} (${chain.id})…` });
        if (wallet.authMode === "privy") {
          await wallet.switchChain(wallet.chainKey);
        } else {
          await ensureSelectedChain(wallet.provider, wallet.chainKey);
        }
        await assertSelectedChain(wallet.provider, wallet.chainKey);
      }
      setFeedback({ tone: "info", message: "Fetching live quote…" });
      let liveQuote = 0n;
      try {
        liveQuote = await quoteTrade({
          chainKey: wallet.chainKey,
          token: token.address,
          factory: token.factory,
          quote: token.quote,
          extraTaxBps: token.extraTaxBps,
          side,
          payWithOkb: effectivePayWithOkb,
          amountIn: amountWei,
        });
      } catch (quoteErr) {
        const msg = plainActionError(quoteErr, "Live quote failed. Trade was not sent — try again.");
        setQuoteError(msg);
        setFeedback({ tone: "error", message: msg });
        setStatus(msg);
        return;
      }
      if (liveQuote <= 0n) {
        const msg = "Live quote unavailable. Trade was not sent without slippage protection.";
        setQuoteError(msg);
        setFeedback({ tone: "error", message: msg });
        setStatus(msg);
        return;
      }
      const minOut = computeMinAmountOut(liveQuote, slipBps);
      const txHash = await executeTrade({
        chainKey: wallet.chainKey,
        walletClient: wallet.walletClient,
        account: wallet.account,
        token: token.address,
        factory: token.factory,
        quote: token.quote,
        extraTaxBps: token.extraTaxBps,
        side,
        payWithOkb: effectivePayWithOkb,
        amountIn: amountWei,
        minOut,
        onProgress: (message) => setFeedback({ tone: "info", message }),
      });
      const okMsg = side === "buy" ? "Buy confirmed on X Layer." : "Sell confirmed on X Layer.";
      setFeedback({ tone: "success", message: okMsg, txHash });
      setStatus(okMsg);
      void wallet.refreshBalance();
    } catch (err) {
      const msg = plainActionError(err, side === "buy" ? "The buy failed. Nothing was bought. Try again." : "The sell failed. Nothing was sold. Try again.");
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
    } finally {
      setSubmitting(false);
    }
  }

  const slipBpsParsed = parseSlippageBps(slippage);
  const slippageInvalid = slipBpsParsed === null;
  let priceImpactBps: number | null = null;
  try {
    const cleaned = amount.trim();
    const amountWei = cleaned ? parseTradeAmount(cleaned, side, inputDecimals) : 0n;
    if (token && amountWei > 0n && quote > 0n) {
      priceImpactBps = computePriceImpactBps({
        side,
        amountIn: amountWei,
        quoteOut: quote,
        poolSpot,
        extraTaxBps: token.extraTaxBps,
        useHop,
        hopQuotePerOkb,
      });
    }
  } catch {
    priceImpactBps = null;
  }
  const priceImpactLabel = priceImpactBps !== null ? `${(priceImpactBps / 100).toFixed(2)}%` : "n/a";
  const highPriceImpact = priceImpactBps !== null && priceImpactBps > HIGH_PRICE_IMPACT_BPS;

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

  const volume24hUsd = market?.stats?.volume24hUsd ?? token?.volume24hUsd ?? 0;
  const priceChange24hPct = market?.stats?.priceChange24hPct ?? token?.priceChange24hPct ?? null;
  const txns24h = market?.stats?.txns24h ?? token?.txns24h ?? { buys: 0, sells: 0 };
  // Until market data arrives, list the swaps this page read from chain itself.
  const recentTrades: FlowTrade[] = market?.trades.length
    ? market.trades
    : token
      ? tape.map((swap) => flowTradeFromSwap(swap, token))
      : [];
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

  function focusSwap(next: "buy" | "sell") {
    setSide(next);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(TRADE_PANEL_ID)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    window.setTimeout(
      () => {
        swapAmountRef.current?.focus({ preventScroll: true });
      },
      reduceMotion ? 0 : 420,
    );
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Token" phoneBar={Boolean(token)} />
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-6">
        {status || wallet.status ? (
          <p className="mb-3 rounded border border-line bg-card px-3 py-2 text-sm" role="status">
            {status || wallet.status}
          </p>
        ) : null}
        {!valid ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Invalid address</h1>
            <p className="mt-2 text-sm text-mute">Check the token link and try again.</p>
          </section>
        ) : !loaded ? (
          <p className="text-sm text-mute">Reading token.</p>
        ) : !token ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">{lookupFailed ? "Token unavailable right now" : "Token not found"}</h1>
            <p className="mt-2 text-sm text-mute">
              {lookupFailed ? "We couldn't check this token. Reload the page in a moment." : deployed ? "This token is not listed on OKPad." : "Awaiting deployment."}
            </p>
          </section>
        ) : (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 sm:gap-6">
            <TokenHero
              token={token}
              meta={meta}
              chainKey={wallet.chainKey}
              change24h={priceChange24hPct}
              watched={watched}
              onToggleWatch={() => setWatched(toggleWatchlist(token.address).includes(token.address.toLowerCase()))}
              onShare={() => void shareToken()}
              xShareUrl={xShareUrl}
              onTrade={focusSwap}
            />
            <div className="empty:hidden">
              <TokenCopycatWarning address={token.address} name={token.name} symbol={token.symbol} image={meta?.image} />
            </div>
            {holderDividends ? (
              <p className="rounded-lg border border-line px-3.5 py-2.5 text-sm leading-relaxed text-ink" data-testid="holder-dividend-note">
                Holding {token.symbol} pays you. The creator&apos;s share of trading fees goes to holders, with no staking.{" "}
                <a href="#holder-dividends" className="whitespace-nowrap text-cobalt hover:underline">
                  See payouts and claim
                </a>
              </p>
            ) : null}
            <PriceChart
              candles={market?.ohlcv ?? []}
              points={points}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              loading={marketLoading}
            />
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
              <div className="grid min-w-0 gap-6 lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1">
                <section id={TRADE_PANEL_ID} aria-label="Trade" className="panel scroll-mt-28 rounded-2xl p-4">
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
                    <button
                      type="button"
                      className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all duration-150 ${side === "buy" ? "bg-cta text-cta-ink shadow-[0_0_18px_rgba(0,227,138,0.20)] hover:bg-cta-hover" : "text-zinc-400 hover:bg-white/[0.04] hover:text-ink"}`}
                      onClick={() => {
                        setSide("buy");
                        setFeedback(null);
                      }}
                    >
                      Buy
                    </button>
                    <button
                      type="button"
                      className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all duration-150 ${side === "sell" ? "bg-rose-500 text-white shadow-[0_0_18px_rgba(244,63,94,0.22)] hover:bg-rose-400" : "text-zinc-400 hover:bg-white/[0.04] hover:text-ink"}`}
                      onClick={() => {
                        setSide("sell");
                        setFeedback(null);
                      }}
                    >
                      Sell
                    </button>
                  </div>
                  {isNonOkb ? (
                    <div className="mt-3 space-y-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={hopDisabledForTax}
                          data-testid="pay-with-okb"
                          className={`rounded border px-2.5 py-1 text-xs ${effectivePayWithOkb ? "border-ink bg-ink text-paper" : "border-line text-mute"} ${hopDisabledForTax ? "cursor-not-allowed opacity-45" : ""}`}
                          onClick={() => {
                            if (!hopDisabledForTax) setPayWithOkb(true);
                          }}
                        >
                          Pay with OKB
                        </button>
                        <button
                          type="button"
                          data-testid="pay-with-quote"
                          className={`rounded border px-2.5 py-1 text-xs ${!effectivePayWithOkb ? "border-ink bg-ink text-paper" : "border-line text-mute"}`}
                          onClick={() => setPayWithOkb(false)}
                        >
                          Pay with {token.quoteSymbol}
                        </button>
                      </div>
                      {hopDisabledForTax ? (
                        <p className="text-xs text-mute" data-testid="taxed-hop-note">
                          {taxedHopBlockedMessage(token.quoteSymbol, token.extraTaxBps)}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <label className="mt-3 block text-sm text-mute">
                    {side === "buy" ? (effectivePayWithOkb || quoteKind(token.quote) === "okb" ? "OKB amount" : `${token.quoteSymbol} amount`) : "Token amount"}
                    <input
                      ref={swapAmountRef}
                      id="token-swap-amount"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={amountInvalid || undefined}
                      className={"mt-1 w-full rounded-xl border px-3 py-2 text-ink " + (amountInvalid ? "border-sell" : "border-line")}
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        setAmountInvalid(false);
                        if (feedback?.tone === "error") setFeedback(null);
                      }}
                    />
                  </label>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {side === "buy"
                      ? ["0.1", "0.5", "1", "5"].map((value) => (
                          <button key={value} type="button" className="rounded border border-line px-2.5 py-1 text-xs tabular text-mute" onClick={() => setAmount(value)}>
                            {value} {effectivePayWithOkb || quoteKind(token.quote) === "okb" ? "OKB" : token.quoteSymbol}
                          </button>
                        ))
                      : [25, 50, 75, 100].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            className="rounded border border-line px-2.5 py-1 text-xs tabular text-mute"
                            onClick={() => {
                              if (tokenBalance <= 0n) return;
                              const part = pct === 100 ? tokenBalance : (tokenBalance * BigInt(pct)) / 100n;
                              setAmount(formatEther(part));
                            }}
                          >
                            {pct}%
                          </button>
                        ))}
                  </div>
                  <div role="group" aria-label="Slippage" className="mt-2 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-mute">Slippage</span>
                      <div className="flex flex-wrap items-center gap-1">
                        {["0.5", "1", "2"].map((value) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={slippage === value}
                            className={`rounded border px-2 py-1 text-xs tabular transition-colors ${slippage === value ? "border-ink bg-white/10 text-ink" : "border-line text-mute hover:text-ink"}`}
                            onClick={() => setSlippage(value)}
                          >
                            {value}%
                          </button>
                        ))}
                        <label className="flex items-center gap-1 text-xs text-mute">
                          <span className="sr-only">Custom slippage percent</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            data-testid="custom-slippage-input"
                            aria-label="Custom slippage percent"
                            aria-invalid={slippageInvalid || undefined}
                            placeholder="Custom"
                            value={slippage}
                            onChange={(e) => setSlippage(e.target.value)}
                            className={`w-16 rounded border bg-transparent px-2 py-1 text-right text-xs tabular text-ink ${slippageInvalid ? "border-sell" : "border-line"}`}
                          />
                          <span>%</span>
                        </label>
                      </div>
                    </div>
                    {slippageInvalid ? (
                      <p className="text-xs text-sell" role="alert" data-testid="slippage-error">
                        Slippage must be between {MIN_SLIPPAGE_PCT}% and {MAX_SLIPPAGE_PCT}%.
                      </p>
                    ) : slipBpsParsed !== null && slipBpsParsed > 500 ? (
                      <p className="text-xs text-amber-300" data-testid="high-slippage-note">
                        High slippage tolerance ({(slipBpsParsed / 100).toFixed(2)}%) may result in a worse execution price.
                      </p>
                    ) : null}
                  </div>
                  <div className="mt-3 space-y-1.5 rounded-xl border border-white/[0.06] bg-black/25 px-3 py-2 text-sm tabular">
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <span className="text-mute">
                        {token.extraTaxBps > 0 ? `You receive (est., after ${token.extraTaxBps / 100}% tax)` : "You receive (est.)"}
                      </span>
                      <span data-testid="quote-output">
                        {quoteError
                          ? "Unavailable"
                          : `${side === "buy" ? formatTokens(quote) : `${formatQuote(quote, effectivePayWithOkb || quoteKind(token.quote) === "okb" ? 18 : token.quoteDecimals)} ${effectivePayWithOkb || quoteKind(token.quote) === "okb" ? "OKB" : token.quoteSymbol}`}${side === "buy" ? ` ${token.symbol}` : ""}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-mute">
                      <span>Price impact: {priceImpactLabel}</span>
                      <span>Pool fee: 1%</span>
                    </div>
                    {quoteError ? (
                      <p className="text-xs text-sell" role="alert" data-testid="quote-error">
                        {quoteError}
                      </p>
                    ) : null}
                    {highPriceImpact && priceImpactBps !== null ? (
                      <p className="border-t border-sell/30 pt-1.5 text-xs text-sell" role="alert" data-testid="price-impact-warning">
                        High price impact ({(priceImpactBps / 100).toFixed(2)}%). This trade moves the pool price by more than 5%.
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    data-testid="trade-submit"
                    disabled={submitting}
                    className={`mt-3 w-full rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${side === "buy" ? "bg-cta text-cta-ink hover:bg-cta-hover hover:shadow-[0_0_20px_rgba(0,227,138,0.22)]" : "bg-rose-500 text-white hover:bg-rose-400 hover:shadow-[0_0_20px_rgba(244,63,94,0.22)]"}`}
                    onClick={() => void trade()}
                  >
                    {submitting
                      ? side === "buy"
                        ? "Buying…"
                        : "Selling…"
                      : side === "buy"
                        ? `Buy ${token.symbol}`
                        : `Sell ${token.symbol}`}
                  </button>
                  <TradeFeedbackBanner feedback={feedback} explorer={chain.explorer} />
                </section>
                {holderDividends ? (
                  <div id="holder-dividends" className="scroll-mt-28">
                    <HolderDividendsPanel token={token} onStatus={setStatus} />
                  </div>
                ) : null}
              </div>
              <div className="grid min-w-0 gap-7 lg:col-start-1 lg:row-start-1">
                <TokenFigures
                  volume24hUsd={volume24hUsd}
                  txns24h={txns24h}
                  holderCount={market && market.holderCount > 0 ? market.holderCount : null}
                  holderCountComplete={market?.holderCountComplete ?? false}
                  top10Pct={top10Pct}
                  paysHolders={holderDividends}
                  pool={poolReserves(token)}
                />
                <TradeFlowBar trades={recentTrades} />
                <TokenTrades trades={recentTrades} symbol={token.symbol} explorer={chain.explorer} loading={marketLoading} />
                <TopHolders holders={displayHolders} top10Pct={top10Pct} loading={marketLoading} />
                {meta?.description ? (
                  <section aria-labelledby="about-heading">
                    <h2 id="about-heading" className="font-display text-sm font-semibold text-ink">
                      From the creator
                    </h2>
                    <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">{meta.description}</p>
                  </section>
                ) : null}
                <CreatorHoldings
                  tokenAddress={token.address}
                  quoteSymbol={token.quoteSymbol}
                  quoteDecimals={token.quoteDecimals}
                  explorer={chain.explorer}
                  chainKey={wallet.chainKey}
                />
                <section aria-labelledby="trust-heading">
                  <h2 id="trust-heading" className="font-display text-sm font-semibold text-ink">
                    Contract facts
                  </h2>
                  <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-mute">
                    <li className="inline-flex items-center gap-1.5 text-ink">
                      <ShieldIcon />
                      {(token.lpNftTokenId ?? token.positionId) > 0n
                        ? `LP Locked Forever, LP NFT #${(token.lpNftTokenId ?? token.positionId).toString()}`
                        : "LP Locked Forever"}
                    </li>
                    <li>No Mint</li>
                    <li>No Pause</li>
                    <li>{`Tax: ${token.extraTaxBps / 100}%`}</li>
                    <li>
                      <a
                        className="text-cobalt hover:underline"
                        href={`https://repo.sourcify.dev/196/${suite.factory}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Launched on OKPad
                      </a>
                    </li>
                    <li>
                      <a
                        className="text-cobalt hover:underline"
                        href={`https://repo.sourcify.dev/196/${suite.lpLocker}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        LP locked
                      </a>
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      Pool <span className="tabular text-ink">{pillAddr(token.pool)}</span>
                      <CopyAddressButton address={token.pool} prefix="Pool" label="Copy" />
                    </li>
                  </ul>
                  {token.extraTaxBps > 0 ? (
                    <p className="mt-2 text-[13px] text-ink" data-testid="tax-scope-note">
                      Tax only applies to trades made through OKPad. Direct Uniswap trades skip it.
                    </p>
                  ) : null}
                  <p className="mt-2 text-[13px] text-mute" data-testid="not-a-review-note">
                    Not a review of this token.
                  </p>
                </section>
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
