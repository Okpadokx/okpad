"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatEther, isAddress, parseUnits, type Address } from "viem";
import { AddressLink } from "@/components/AddressLink";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { copyText, useToast } from "@/components/ToastProvider";
import { ShieldIcon } from "@/components/BrandMark";
import { PriceChart } from "@/components/PriceChart";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { HolderDividendsBadge, HolderDividendsPanel } from "@/components/HolderDividendsPanel";
import { TokenAvatar } from "@/components/TokenAvatar";
import { TokenComments } from "@/components/TokenComments";
import { useWalletSession } from "@/components/WalletSession";
import { TradeFeedbackBanner, type TradeFeedback } from "@/components/TradeFeedbackBanner";
import { plainActionError } from "@/lib/formErrors";
import { APP_SITE_URL, LAUNCHPAD_ADDRESS, LP_LOCKER_ADDRESS, isHiddenExploreToken, isImpersonationToken } from "@/lib/config";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { formatDexNumber, formatOkb, formatPctChange, formatQuote, formatRelativeTime, formatTokens, formatUsdCompact, formatUsdPrice, formatUsdVolume, parseOkb, parseTradeAmount, pillAddr, shortAddr } from "@/lib/format";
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
import { parseMetadata } from "@/lib/metadata";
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
  const [impersonation, setImpersonation] = useState(initialSnapshot?.impersonation === true);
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
  const [chartUnderTradeBar, setChartUnderTradeBar] = useState(false);
  const chain = CHAINS[wallet.chainKey];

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
        let impersonationNow = false;
        try {
          const snapshot = await fetchTokenSnapshot(wallet.chainKey, rawAddress);
          found = snapshot.token;
          deployedNow = snapshot.deployed;
          impersonationNow = snapshot.impersonation;
        } catch {
          const state = await readLaunchpadState(wallet.chainKey);
          deployedNow = state.deployed;
          const priced = await attachUsdPrices(wallet.chainKey, state.tokens);
          const match = isHiddenExploreToken(rawAddress)
            ? null
            : priced.find((row) => row.address.toLowerCase() === rawAddress.toLowerCase()) || null;
          // Tokens that impersonate OKPad show the unofficial-token notice instead of the trading view.
          impersonationNow = match !== null && isImpersonationToken(match);
          found = impersonationNow ? null : match;
        }
        if (cancelled) return;
        setImpersonation(impersonationNow);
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
              readHolders(wallet.chainKey, loadedToken.address, [loadedToken.pool, loadedToken.creator, loadedToken.feeRecipient]).catch(() => []),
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
        if (!cancelled) setStatus("Could not read this token from the current network.");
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
  useEffect(() => {
    if (!token) {
      setChartUnderTradeBar(false);
      return;
    }
    const update = () => {
      if (window.innerWidth >= 640) {
        setChartUnderTradeBar(false);
        return;
      }
      const chart = document.querySelector('[data-testid="price-chart"]');
      if (!chart) {
        setChartUnderTradeBar(false);
        return;
      }
      const rect = chart.getBoundingClientRect();
      const barTop = window.innerHeight - 72;
      setChartUnderTradeBar(rect.bottom > barTop && rect.top < window.innerHeight);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [token, marketLoading, loaded]);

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
    const top = holders.slice(0, 10).reduce((sum, holder) => sum + holder.balance, 0n);
    const bps = (top * 10_000n) / token.totalSupply;
    return (Number(bps) / 100).toFixed(2);
  })();

  const volume24hUsd = market?.stats?.volume24hUsd ?? token?.volume24hUsd ?? 0;
  const priceChange24hPct = market?.stats?.priceChange24hPct ?? token?.priceChange24hPct ?? null;
  const txns24h = market?.stats?.txns24h ?? token?.txns24h ?? { buys: 0, sells: 0 };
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
    document.getElementById("token-swap-panel")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    window.setTimeout(
      () => {
        swapAmountRef.current?.focus({ preventScroll: true });
      },
      reduceMotion ? 0 : 420,
    );
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Token" />
      <main className="mx-auto max-w-6xl px-3 py-4 pb-44 sm:px-4 sm:pb-4">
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
            <h1 className="font-display text-lg font-semibold">Token not found</h1>
            <p className="mt-2 text-sm text-mute">
              {deployed ? "This token is not listed on OKPad." : "Awaiting deployment."}
            </p>
          </section>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
            <section className="panel rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <TokenAvatar symbol={token.symbol} address={token.address} image={meta?.image} size={48} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                      {token.name} <span className="text-mute">{token.symbol}</span>
                    </h1>
                    <button
                      type="button"
                      aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
                      aria-pressed={watched}
                      className={`rounded-lg border px-2 py-1 text-sm transition-colors ${watched ? "border-[#00E38A]/50 bg-[#00E38A]/10 text-[#00E38A]" : "border-white/[0.08] text-mute hover:border-white/20 hover:text-ink"}`}
                      onClick={() => setWatched(toggleWatchlist(token.address).includes(token.address.toLowerCase()))}
                    >
                      ★
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                    <CopyAddressButton address={token.address} label="Copy CA" showAddress />
                    <a className="text-xs text-cobalt" href={explorerAddressUrl(wallet.chainKey, token.address)} target="_blank" rel="noopener noreferrer">
                      OKX Explorer
                    </a>
                    <button
                      type="button"
                      className="rounded border border-line px-2 py-0.5 text-xs text-mute hover:text-ink"
                      onClick={() => void shareToken()}
                    >
                      Share
                    </button>
                    <a
                      className="rounded border border-line px-2 py-0.5 text-xs text-mute hover:text-ink"
                      href={xShareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Post on X
                    </a>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span>
                      Creator <AddressLink address={token.creator} />
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-mute">
                      Pool <span className="tabular text-ink">{pillAddr(token.pool)}</span>
                      <CopyAddressButton address={token.pool} prefix="Pool" label="Copy" />
                    </span>
                  </div>
                </div>
              </div>
              {meta?.description ? <p className="mt-3 text-sm text-mute">{meta.description}</p> : null}
              {meta?.twitter || meta?.telegram || meta?.website ? (
                <div className="mt-3 flex flex-wrap gap-3 text-sm">
                  {meta?.twitter ? <a className="text-cobalt hover:underline" href={meta.twitter} target="_blank" rel="noopener noreferrer">X</a> : null}
                  {meta?.telegram ? <a className="text-cobalt hover:underline" href={meta.telegram} target="_blank" rel="noopener noreferrer">Telegram</a> : null}
                  {meta?.website ? <a className="text-cobalt hover:underline" href={meta.website} target="_blank" rel="noopener noreferrer">Website</a> : null}
                </div>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat
                  label="Market cap"
                  value={formatUsdCompact(token.marketCapUsd)}
                  hint={`${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`}
                />
                <Stat
                  label="Price"
                  value={formatUsdPrice(token.priceUsd)}
                  hint={`${formatQuote(token.price, 18, 8)} ${token.quoteSymbol}`}
                />
                <Stat
                  label="24h Volume"
                  value={formatUsdVolume(volume24hUsd)}
                  hint={`${txns24h.buys}B / ${txns24h.sells}S`}
                />
                <Stat
                  label="24h Change"
                  value={formatPctChange(priceChange24hPct)}
                  hint={`Paired with ${token.quoteSymbol}`}
                  tone={priceChange24hPct === null ? undefined : priceChange24hPct > 0 ? "up" : priceChange24hPct < 0 ? "down" : undefined}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-mute" aria-label="Trust and safety">
                <span className="inline-flex items-center gap-1 text-ink">
                  <ShieldIcon />
                  {(token.lpNftTokenId ?? token.positionId) > 0n
                    ? `LP Locked Forever · LP NFT #${(token.lpNftTokenId ?? token.positionId).toString()}`
                    : "LP Locked Forever"}
                </span>
                <span>·</span>
                <span>No Mint</span>
                <span>·</span>
                <span>No Pause</span>
                <span>·</span>
                <span>{token.quoteSymbol}</span>
                <span>·</span>
                <span>{`Tax: ${token.extraTaxBps / 100}%`}</span>
                <span>·</span>
                <span>Top 10 Holders {top10Pct}%</span>
                <span>·</span>
                <a
                  className="inline-flex items-center gap-1 text-cobalt hover:underline"
                  href={`https://repo.sourcify.dev/196/${LAUNCHPAD_ADDRESS}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ShieldIcon />
                  Sourcify Verified Factory
                </a>
                <span>·</span>
                <a
                  className="text-cobalt hover:underline"
                  href={`https://repo.sourcify.dev/196/${LP_LOCKER_ADDRESS}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Verified LP Locker
                </a>
                {holderDividends ? <HolderDividendsBadge /> : null}
              </div>
              <div className="mt-4 pb-2 sm:pb-0">
                <PriceChart
                  candles={market?.ohlcv ?? []}
                  points={points}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  loading={marketLoading}
                />
              </div>
              <div id="token-swap-panel" className="mt-4 grid scroll-mt-28 grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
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
            <aside className="grid gap-4">
              {holderDividends ? <HolderDividendsPanel token={token} onStatus={setStatus} /> : null}
              <section className="panel relative overflow-hidden rounded-2xl p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                  <h2 className="font-display text-sm font-semibold tracking-tight text-white">Top Holders</h2>
                  <span className="tabular text-xs text-mute">Top 10: {top10Pct}%</span>
                </div>
                {displayHolders.length === 0 ? (
                  <p className="text-sm text-mute">{marketLoading ? "Loading holders…" : "No holder balances found."}</p>
                ) : (
                  <ul className="space-y-1.5 text-sm">
                    {displayHolders.slice(0, 15).map((holder) => (
                      <li key={holder.address} className="flex items-center justify-between gap-2 border-b border-line/60 pb-1.5 last:border-0 last:pb-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <AddressLink address={holder.address} />
                          {holder.label ? (
                            <span className="rounded border border-line bg-raised px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-mute">
                              {holder.label}
                            </span>
                          ) : null}
                        </div>
                        <div className="shrink-0 text-right tabular">
                          <div className="text-xs text-ink">{holder.pct.toFixed(2)}%</div>
                          <div className="text-[11px] text-mute">{formatTokens(BigInt(holder.balance))}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="panel relative overflow-hidden rounded-2xl p-3.5">
                <span aria-hidden="true" className="absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/70 to-transparent" />
                <h2 className="mb-2 border-b border-white/[0.06] pb-2 font-display text-sm font-semibold tracking-tight text-white">Recent trades</h2>
                {market && market.trades.length > 0 ? (
                  market.trades.slice(0, 15).map((item) => (
                    <div key={`${item.txHash}-${item.kind}`} className="border-b border-line py-2 text-sm last:border-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4 ${item.kind === "buy" ? "border-[#00E38A]/25 bg-[#00E38A]/[0.12] text-[#00E38A]" : "border-rose-500/25 bg-rose-500/[0.12] text-rose-400"}`}>
                            {item.kind === "buy" ? "Buy" : "Sell"}
                          </span>
                          <span className={`tabular truncate font-semibold ${item.kind === "buy" ? "text-[#00E38A]" : "text-rose-400"}`}>{formatUsdVolume(item.volumeUsd)}</span>
                        </span>
                        <span className="tabular text-xs text-mute">{formatRelativeTime(item.timestamp)}</span>
                      </div>
                      <div className="mt-0.5 tabular text-xs text-mute">
                        {formatDexNumber(item.tokenAmount, 2)} {token.symbol} · {formatDexNumber(item.quoteAmount, 4)} {item.quoteSymbol}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <AddressLink address={item.trader} />
                        <span className="text-mute">·</span>
                        <a className="tabular text-xs text-cobalt" href={`${chain.explorer}/tx/${item.txHash}`} target="_blank" rel="noopener noreferrer">
                          {shortAddr(item.txHash)}
                        </a>
                      </div>
                    </div>
                  ))
                ) : tape.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-white/10 bg-white/[0.015] px-3 py-5 text-center text-sm text-zinc-400">{marketLoading ? "Loading trades…" : "No trades recorded yet."}</p>
                ) : (
                  tape.slice(0, 12).map((item) => (
                    <div key={`${item.txHash}-${item.kind}`} className="border-b border-line py-2 text-sm last:border-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4 ${item.kind === "buy" ? "border-[#00E38A]/25 bg-[#00E38A]/[0.12] text-[#00E38A]" : "border-rose-500/25 bg-rose-500/[0.12] text-rose-400"}`}>
                          {item.kind === "buy" ? "Buy" : "Sell"}
                        </span>
                        <span className={`tabular text-sm font-semibold ${item.kind === "buy" ? "text-[#00E38A]" : "text-rose-400"}`}>{formatOkb(item.okb)} OKB</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <AddressLink address={item.trader} />
                        <span className="text-mute">·</span>
                        <a className="tabular text-xs text-cobalt" href={`${chain.explorer}/tx/${item.txHash}`} target="_blank" rel="noopener noreferrer">
                          {shortAddr(item.txHash)}
                        </a>
                      </div>
                    </div>
                  ))
                )}
              </section>
              <Link href="/" className="text-sm text-cobalt">
                Back to Explore
              </Link>
            </aside>
            <div className="lg:col-span-2">
              <TokenComments tokenAddress={token.address} />
            </div>
          </div>
        )}
      </main>
      {token && !chartUnderTradeBar ? (
        <MobileTradeBar
          side={side}
          onTrade={(next) => focusSwap(next)}
          address={token.address}
          onShare={() => void shareToken()}
        />
      ) : null}
      <SiteFooter padded />
    </div>
  );
}

function MobileTradeBar({
  side,
  onTrade,
  address,
  onShare,
}: {
  side: "buy" | "sell";
  onTrade: (side: "buy" | "sell") => void;
  address: string;
  onShare: () => void;
}) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 glass-bar border-t sm:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label="Quick trade actions"
      data-testid="mobile-trade-bar"
    >
      <div className="mx-auto grid max-w-6xl grid-cols-4 gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => onTrade("buy")}
          aria-pressed={side === "buy"}
          className="h-11 rounded-xl bg-cta hover:bg-cta-hover text-sm font-semibold text-cta-ink active:opacity-80"
        >
          Buy
        </button>
        <button
          type="button"
          onClick={() => onTrade("sell")}
          aria-pressed={side === "sell"}
          className="h-11 rounded-xl bg-sell text-sm font-semibold text-paper active:opacity-80"
        >
          Sell
        </button>
        <CopyAddressButton
          address={address}
          label="Copy CA"
          className="h-11 rounded-xl border border-line text-sm text-ink active:bg-raised"
        />
        <button
          type="button"
          onClick={onShare}
          className="h-11 rounded-xl border border-line text-sm text-ink active:bg-raised"
        >
          Share
        </button>
      </div>
    </nav>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "up" | "down" }) {
  const toneClass = tone === "up" ? "text-[#00E38A]" : tone === "down" ? "text-rose-400" : "text-white";
  const edge =
    tone === "up"
      ? "border-[#00E38A]/20 bg-[#00E38A]/[0.04]"
      : tone === "down"
        ? "border-rose-500/20 bg-rose-500/[0.04]"
        : "border-white/[0.07] bg-white/[0.02]";
  return (
    <div className={`relative min-w-0 overflow-hidden rounded-xl border px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors duration-150 hover:border-white/[0.16] ${edge}`}>
      <div className="truncate text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-400">{label}</div>
      <div className={`tabular mt-1 truncate text-base font-semibold tracking-tight sm:text-lg ${toneClass}`}>{value}</div>
      {hint ? <div className="tabular mt-0.5 truncate text-[11px] text-zinc-500">{hint}</div> : null}
    </div>
  );
}
