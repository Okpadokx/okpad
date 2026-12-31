"use client";

import { bufferedContractGas } from "@/lib/gasBuffer";
import { waitForSuccessfulReceipt } from "@/lib/receipts";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatEther, parseUnits, type Address, type WalletClient } from "viem";
import { AddressLink } from "@/components/AddressLink";
import { BrandMark, ShieldIcon } from "@/components/BrandMark";
import { SiteFooter } from "@/components/SiteFooter";
import { TokenAvatar } from "@/components/TokenAvatar";
import { VanitySaltMiner } from "@/components/VanitySaltMiner";
import { CommandJump } from "@/components/CommandJump";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import {
  CLEAR_TOKEN_SEARCH_EVENT,
  FOCUS_TOKEN_SEARCH_EVENT,
  TOKEN_SEARCH_SELECTOR,
} from "@/components/SearchShortcut";
import { ProfileButton } from "@/components/ProfileButton";
import { WalletControls } from "@/components/WalletControls";
import { TradeFeedbackBanner, type TradeFeedback } from "@/components/TradeFeedbackBanner";
import { ActionFeedback, revealField, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { preflightContract } from "@/lib/preflight";
import {
  READ_TIMEOUT_MS,
  countLaunchErrors,
  firstLaunchErrorField,
  plainActionError,
  validateLaunchForm,
  isRevertError,
  waitForWallet,
  withTimeout,
  type LaunchField,
  type LaunchFieldErrors,
} from "@/lib/formErrors";
import type { LaunchFormInput } from "@/lib/formErrors";
import { readWatchlist, toggleWatchlist } from "@/lib/watchlist";
import {
  APP_NAME,
  DEFAULT_MC_PRESET,
  FEE_ROUTER_ADDRESS,
  LAUNCH_FEE_OKB,
  LAUNCHPAD_ADDRESS,
  LP_LOCKER_ADDRESS,
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  holderDividendFactoryReady,
  defaultPublicTradeToken,
  mergeCollectTokens,
  ownsFeeToken,
  publicPendingBuybackOkb,
  aggregateExploreTokens,
  visibleExploreTape,
  visibleExploreTokens,
} from "@/lib/config";
import { predictLaunchDividendPool, resolveDividendPool, syncDividendPoolRewards } from "@/lib/dividends";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
import { formatGas, formatOkb, formatPctChange, formatPoolLiquidity, formatQuote, formatTokens, formatUsdCompact, formatUsdPrice, formatUsdVolume, parseOkb, parseTradeAmount,
  parseQuoteUnits, shortAddr } from "@/lib/format";
import { QUOTE_ASSETS, QUOTE_GROUPS, TAX_PRESETS, quoteByAddress, quoteKind } from "@/lib/quotes";
import { attachUsdPrices, fallbackUsdPrices, readQuoteUsdPrices, startingMcLabel } from "@/lib/prices";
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
import { encodeMetadata, parseMetadata, sanitizeLaunchText, sanitizeText, sanitizeUrl } from "@/lib/metadata";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";
import { tapeFromJson, type ActivityTapeItem, type PublicActivity } from "@/lib/activityCodec";
import type { TokenMarketPayload } from "@/lib/marketData";
import { feeFromJson, quoteUsdPricesFromJson, tokenFromJson, type LaunchSnapshot } from "@/lib/snapshotCodec";
import { erc20Abi, feeRouterAbi, launchpadAbi, lpLockerAbi } from "@/lib/abi";
import {
  getPublicClient,
  quoteSwap,
  readBurnTape,
  readCreatorFees,
  readCreatorQuoteFees,
  readHolders,
  protocolStatsFrom,
  readLaunchpadState,
  readTelemetry,
  type ProtocolStats,
  type BurnTapeItem,
  type FeeRouterState,
  type Telemetry,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { assertAddress, assertSelectedChain, ensureSelectedChain, hasInjectedWallet, readChainId, walletErrorMessage, type EthereumProvider } from "@/lib/wallet";

type Tab = "explore" | "launch" | "trade" | "earn" | "burn";
type Filter = "all" | "trending" | "volume" | "newest" | "tax" | "dividends" | "mcap" | "movers" | "last" | "watch";

const TABS: { id: Tab; label: string }[] = [
  { id: "explore", label: "Explore" },
  { id: "launch", label: "Launch" },
  { id: "trade", label: "Trade" },
  { id: "earn", label: "Earn" },
  { id: "burn", label: "Burn" },
];

const MOBILE_TABS: { id: Tab; label: string }[] = [
  { id: "explore", label: "Explore" },
  { id: "launch", label: "Launch" },
  { id: "trade", label: "Trade" },
  { id: "earn", label: "Earn" },
];

function mergeUsdPrices(base: Record<string, number>, extra: Record<string, number>): Record<string, number> {
  const next = { ...base };
  for (const [id, usd] of Object.entries(extra)) {
    if (Number.isFinite(usd) && usd > 0) next[id] = usd;
  }
  return next;
}

function pricesFromTokens(tokens: TokenRow[]): Record<string, number> {
  const prices: Record<string, number> = {};
  for (const token of tokens) {
    if (!(token.quoteUsd > 0)) continue;
    const asset = quoteByAddress(token.quote);
    if (asset) prices[asset.id] = token.quoteUsd;
    else if (token.quoteSymbol === "OKB") prices.OKB = token.quoteUsd;
  }
  return prices;
}

function bootLaunchSnapshot(snapshot?: LaunchSnapshot | null) {
  if (!snapshot) return null;
  const tokens = snapshot.tokens.map(tokenFromJson);
  const feeRouter = feeFromJson(snapshot.feeRouter);
  return {
    tokens,
    feeRouter,
    deployed: snapshot.deployed,
    chainId: snapshot.chainId,
    blockNumber: snapshot.blockNumber ? BigInt(snapshot.blockNumber) : null,
    stats: protocolStatsFrom(tokens, feeRouter, []),
    quoteUsdPrices: mergeUsdPrices(quoteUsdPricesFromJson(snapshot.quoteUsdPrices), pricesFromTokens(tokens)),
  };
}

export default function LaunchApp({ initialSnapshot = null }: { initialSnapshot?: LaunchSnapshot | null }) {
  const session = useWalletSession();
  const chainKey = session.chainKey;
  const account = session.account;
  const provider = session.provider;
  const walletClient = session.walletClient;
  const boot = bootLaunchSnapshot(initialSnapshot);
  const [tab, setTab] = useState<Tab>("explore");
  const [telemetry, setTelemetry] = useState<Telemetry>({
    chainId: boot?.chainId ?? null,
    blockNumber: boot?.blockNumber ?? null,
    gasPrice: null,
    rpcOk: boot?.chainId != null,
  });
  const [tokens, setTokens] = useState<TokenRow[]>(boot?.tokens ?? []);
  const [feeRouter, setFeeRouter] = useState<FeeRouterState | null>(boot?.feeRouter ?? null);
  const [deployed, setDeployed] = useState(boot?.deployed ?? false);
  const [ready, setReady] = useState(Boolean(boot));
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [burns, setBurns] = useState<BurnTapeItem[]>([]);
  const [stats, setStats] = useState<ProtocolStats>(boot?.stats ?? { tokensLaunched: 0, volume24h: 0n, totalTrades: 0, pendingBuybackOKB: 0n });
  const [swaps, setSwaps] = useState<TradeTapeItem[]>([]);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("trending");
  const [quoteFilter, setQuoteFilter] = useState<"all" | "okb" | "usdc" | "stock">("all");
  const [selected, setSelected] = useState<Address | null>(boot?.tokens[0]?.address ?? null);
  const [status, setStatus] = useState("");
  const [creatorClaim, setCreatorClaim] = useState(0n);
  const [quoteUsdPrices, setQuoteUsdPrices] = useState<Record<string, number>>(boot?.quoteUsdPrices ?? {});
  const [dividendTokens, setDividendTokens] = useState<Set<string>>(new Set());
  const [dividendsChecked, setDividendsChecked] = useState(false);
  const dividendCache = useRef(new Map<string, boolean>());
  const searchFocusPending = useRef(false);

  const chain = CHAINS[chainKey];

  const refreshLock = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    try {
      let state: { tokens: TokenRow[]; feeRouter: FeeRouterState | null; deployed: boolean };
      let tel: Telemetry;
      let nextQuoteUsdPrices: Record<string, number> = {};
      try {
        const snapshot = await fetchLaunchSnapshot(chainKey);
        state = snapshot;
        nextQuoteUsdPrices = mergeUsdPrices(snapshot.quoteUsdPrices, pricesFromTokens(snapshot.tokens));
        tel = {
          chainId: snapshot.chainId,
          blockNumber: snapshot.blockNumber,
          gasPrice: null,
          rpcOk: snapshot.chainId !== null,
        };
      } catch {
        const [fallbackTel, fallbackState] = await Promise.all([readTelemetry(chainKey), readLaunchpadState(chainKey)]);
        tel = fallbackTel;
        const priced = await attachUsdPrices(chainKey, fallbackState.tokens);
        state = { ...fallbackState, tokens: priced };
        nextQuoteUsdPrices = pricesFromTokens(priced);
      }
      setTelemetry(tel);
      setTokens(state.tokens);
      setFeeRouter(state.feeRouter);
      setDeployed(state.deployed);
      setQuoteUsdPrices((prev) => mergeUsdPrices(prev, nextQuoteUsdPrices));
      setReady(true);
      setStats(protocolStatsFrom(state.tokens, state.feeRouter, []));
      if (!selected && state.tokens[0]) setSelected(state.tokens[0].address);

      void Promise.all([
        readBurnTape(chainKey).catch(() => []),
        fetch(`/api/activity?chain=${chainKey}`)
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null) as Promise<PublicActivity | null>,
        tel.gasPrice === null ? readTelemetry(chainKey).catch(() => tel) : Promise.resolve(tel),
      ]).then(([burnLogs, activity, nextTel]) => {
        setBurns(burnLogs);
        const trades = (activity?.tape ?? []).map((item: ActivityTapeItem) => tapeFromJson(item));
        setTape(trades);
        setSwaps(trades);
        setStats(protocolStatsFrom(state.tokens, state.feeRouter, trades));
        setTelemetry(nextTel);
      });
    } finally {
      setReady(true);
      refreshLock.current = false;
    }
  }, [chainKey, selected]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 12_000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    setWatchlist(readWatchlist());
  }, []);

  useEffect(() => {
    const next = new URLSearchParams(window.location.search).get("tab");
    if (next === "explore" || next === "launch" || next === "trade" || next === "earn" || next === "burn") {
      setTab(next);
    }
    if (new URLSearchParams(window.location.search).get("focusSearch") === "1") {
      setTab("explore");
      searchFocusPending.current = true;
    }
  }, []);

  // Resolve which launches route creator fees to a HolderDividendPool, only when that filter is used.
  useEffect(() => {
    if (filter !== "dividends" || tokens.length === 0) return;
    let cancelled = false;
    const cache = dividendCache.current;
    (async () => {
      const entries = await Promise.all(
        tokens.map(async (token) => {
          const key = chainKey + ":" + token.address.toLowerCase();
          const cached = cache.get(key);
          if (cached !== undefined) return [token.address.toLowerCase(), cached] as const;
          try {
            const resolved = await resolveDividendPool(chainKey, token);
            cache.set(key, resolved.enabled);
            return [token.address.toLowerCase(), resolved.enabled] as const;
          } catch {
            return [token.address.toLowerCase(), false] as const;
          }
        }),
      );
      if (cancelled) return;
      setDividendTokens(new Set(entries.filter(([, enabled]) => enabled).map(([address]) => address)));
      setDividendsChecked(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [filter, tokens, chainKey]);

  useEffect(() => {
    setDividendsChecked(false);
    setDividendTokens(new Set());
  }, [chainKey]);

  // "/" shortcut: switch to Explore if needed, then focus the feed search.
  useEffect(() => {
    const onFocus = (event: Event) => {
      const detail = (event as CustomEvent<{ handled: boolean }>).detail;
      if (detail) detail.handled = true;
      const input = document.querySelector<HTMLInputElement>(TOKEN_SEARCH_SELECTOR);
      if (input && input.getClientRects().length > 0) {
        input.focus();
        input.select();
        return;
      }
      searchFocusPending.current = true;
      setTab("explore");
    };
    const onClear = () => setQuery("");
    window.addEventListener(FOCUS_TOKEN_SEARCH_EVENT, onFocus);
    window.addEventListener(CLEAR_TOKEN_SEARCH_EVENT, onClear);
    return () => {
      window.removeEventListener(FOCUS_TOKEN_SEARCH_EVENT, onFocus);
      window.removeEventListener(CLEAR_TOKEN_SEARCH_EVENT, onClear);
    };
  }, []);

  useEffect(() => {
    if (tab !== "explore" || !searchFocusPending.current) return;
    searchFocusPending.current = false;
    const id = window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>(TOKEN_SEARCH_SELECTOR);
      input?.focus();
      input?.select();
    });
    return () => window.cancelAnimationFrame(id);
  }, [tab]);

  useEffect(() => {
    if (!account) {
      setCreatorClaim(0n);
      return;
    }
    readCreatorFees(chainKey, account).then(setCreatorClaim).catch(() => setCreatorClaim(0n));
  }, [account, chainKey, feeRouter]);

  // Internal pre-launch verification tokens stay out of the Explore feed (see HIDDEN_EXPLORE_TOKENS).
  const exploreTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const exploreTape = useMemo(() => visibleExploreTape(tape, tokens), [tape, tokens]);
  // The same verification tokens stay out of the Trade picker, its default selection and its recent trades.
  const tradeTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const tradeToken = useMemo(() => defaultPublicTradeToken(tokens, selected), [tokens, selected]);
  const exploreStats = useMemo(
    () => ({
      ...stats,
      tokensLaunched: visibleExploreTokens(tokens).length,
      // Volume counts impersonation tokens too, even though they are hidden from the list.
      volume24hUsdTotal: aggregateExploreTokens(tokens).reduce((sum, t) => sum + (Number(t.volume24hUsd) || 0), 0),
    }),
    [stats, tokens],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = exploreTokens.filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.symbol.toLowerCase().includes(q) || t.address.toLowerCase().includes(q),
    );
    if (filter === "watch") rows = rows.filter((token) => watchlist.includes(token.address.toLowerCase()));
    if (filter === "tax") rows = rows.filter((token) => token.extraTaxBps > 0);
    if (filter === "dividends") rows = rows.filter((token) => dividendTokens.has(token.address.toLowerCase()));
    if (quoteFilter !== "all") rows = rows.filter((token) => quoteKind(token.quote) === quoteFilter);
    if (filter === "trending" || filter === "tax" || filter === "dividends") {
      const score = (token: TokenRow) => {
        const txCount = (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
        return txCount * 10 + (token.volume24hUsd || 0);
      };
      rows = [...rows].sort((a, b) => (score(b) - score(a)) || (b.marketCapUsd - a.marketCapUsd) || Number(b.createdAt - a.createdAt));
    } else if (filter === "volume") {
      rows = [...rows].sort((a, b) => ((b.volume24hUsd || 0) - (a.volume24hUsd || 0)) || Number(b.createdAt - a.createdAt));
    } else if (filter === "mcap") {
      rows = [...rows].sort((a, b) => (b.marketCapUsd - a.marketCapUsd) || Number(b.marketCap - a.marketCap));
    } else if (filter === "last") {
      const last = new Map<string, bigint>();
      for (const item of swaps) last.set(item.token.toLowerCase(), item.blockNumber);
      rows = [...rows].sort((a, b) => Number((last.get(b.address.toLowerCase()) ?? 0n) - (last.get(a.address.toLowerCase()) ?? 0n)));
    } else if (filter === "movers") {
      const move = (token: TokenRow) => {
        if (token.priceChange24hPct !== null && Number.isFinite(token.priceChange24hPct)) {
          return Math.abs(token.priceChange24hPct) * 100;
        }
        if (token.startingMcOkb === 0n || token.totalSupply === 0n) return 0;
        const start = (token.startingMcOkb * 10n ** 18n) / token.totalSupply;
        if (start === 0n) return 0;
        const delta = token.price > start ? token.price - start : start - token.price;
        return Number((delta * 10_000n) / start);
      };
      rows = [...rows].sort((a, b) => move(b) - move(a));
    } else rows = [...rows].sort((a, b) => Number(b.createdAt - a.createdAt));
    return rows;
  }, [exploreTokens, query, filter, swaps, watchlist, quoteFilter, dividendTokens]);

  const active = tradeToken;
  const rawStatus = status || session.status;
  // "Connected 0x…" is redundant with the wallet button, so it never gets a banner.
  const bannerStatus = /^Connected\b/i.test(rawStatus.trim()) ? "" : rawStatus;

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-x-4 sm:px-4">
          <div className="flex shrink-0 items-center gap-2">
            <BrandMark size={28} />
            <div className="font-display text-sm font-semibold tracking-tight">{APP_NAME}</div>
          </div>
          <nav className="hidden min-w-0 items-center gap-0.5 md:order-last md:flex md:w-full xl:order-none xl:w-auto" aria-label="App sections">
            {TABS.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`rounded-lg px-2.5 py-1.5 text-sm transition-colors md:px-3 ${tab === item.id ? "bg-cta font-semibold text-cta-ink hover:bg-cta-hover" : "text-mute hover:bg-white/[0.04] hover:text-ink"}`}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              className={`hidden rounded-lg px-2 py-1.5 text-xs sm:inline-flex md:hidden ${tab === "burn" ? "text-ink" : "text-mute hover:text-ink"}`}
              onClick={() => setTab("burn")}
            >
              Burn
            </button>
            <Link href="/analytics" className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex md:text-sm">
              Analytics
            </Link>
            <Link href="/leaderboard" className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex md:text-sm">
              Leaderboard
            </Link>
            <Link
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs (opens in a new tab)"
              className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink sm:inline-flex md:text-sm"
            >
              Docs ↗
            </Link>
            <ProfileButton />
            <WalletControls />
          </div>
        </div>
        <CommandJump trigger={false} />
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-xs text-mute sm:hidden" aria-label="Quick links">
          <button
            type="button"
            className={`rounded border border-line px-2 py-1 ${tab === "burn" ? "text-ink" : ""}`}
            onClick={() => setTab("burn")}
          >
            Burn
          </button>
          <Link href="/analytics" className="rounded border border-line px-2 py-1">
            Analytics
          </Link>
          <Link href="/leaderboard" className="rounded border border-line px-2 py-1">
            Leaderboard
          </Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer" className="rounded border border-line px-2 py-1">
            Docs <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto min-w-0 max-w-6xl px-3 pb-24 pt-3 sm:px-4 md:pb-6">
        {!ready ? (
          <p className="mb-2 text-xs text-mute">Reading live markets.</p>
        ) : !deployed ? (
          <p className="mb-2 text-xs text-mute">Awaiting deployment. Counters stay at 0.</p>
        ) : null}
        {session.account && session.walletChainId !== null && session.walletChainId !== 196 ? (
          <p className="mb-3 flex flex-wrap items-center gap-2 rounded border border-line bg-card px-3 py-2 text-sm text-sell" role="status">
            Switch back to X Layer 196.
            <button className="rounded border border-line px-2 py-0.5 text-xs text-ink" onClick={() => session.switchMainnet()}>
              Switch to 196
            </button>
          </p>
        ) : null}
        {bannerStatus ? (
          <p className="mb-3 rounded border border-line bg-card px-3 py-2 text-sm text-ink" role="status">
            {bannerStatus}
          </p>
        ) : null}

        {tab === "explore" && (
          <ExploreView
            tokens={filtered}
            query={query}
            setQuery={setQuery}
            filter={filter}
            setFilter={setFilter}
            tape={exploreTape}
            stats={exploreStats}
            watchlist={watchlist}
            dividendsChecked={dividendsChecked}
            onToggleWatch={(addr) => setWatchlist(toggleWatchlist(addr))}
            explorer={chain.explorer}
            deployed={deployed}
            ready={ready}
            feeRouter={feeRouter}
            onLaunch={() => setTab("launch")}
            onTrade={(addr) => {
              setSelected(addr);
              setTab("trade");
              if (typeof window !== "undefined") {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
          />
        )}
        {tab === "launch" && (
          <LaunchView
            account={account}
            walletClient={walletClient}
            provider={provider}
            chainKey={chainKey}
            deployed={ready ? deployed : true}
            snapshotUsdPrices={quoteUsdPrices}
            setStatus={setStatus}
            onLaunched={refresh}
          />
        )}
        {tab === "trade" && (
          <TradeView
            token={active}
            tokens={tradeTokens}
            setSelected={setSelected}
            account={account}
            walletClient={walletClient}
            provider={provider}
            chainKey={chainKey}
            tape={exploreTape}
            deployed={ready ? deployed : true}
            setStatus={setStatus}
            onDone={refresh}
          />
        )}
        {tab === "earn" && (
          <EarnView
            account={account}
            walletClient={walletClient}
            provider={provider}
            chainKey={chainKey}
            creatorClaim={creatorClaim}
            tokens={tokens}
            deployed={ready ? deployed : true}
            setStatus={setStatus}
            onDone={refresh}
          />
        )}
        {tab === "burn" && (
          <BurnView
            feeRouter={feeRouter}
            burns={burns}
            publicPendingBuyback={publicPendingBuybackOkb(feeRouter?.pendingBuybackOKB, tokens)}
            walletClient={walletClient}
            provider={provider}
            chainKey={chainKey}
            account={account}
            explorer={chain.explorer}
            deployed={ready ? deployed : true}
            setStatus={setStatus}
            onDone={refresh}
          />
        )}
      </main>
      <SiteFooter padded />

      <nav className="fixed inset-x-0 bottom-0 z-30 glass-bar border-t md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="App sections">
        <div className="grid grid-cols-5">
          {MOBILE_TABS.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] ${tab === item.id ? "text-[#00E38A]" : "text-mute"}`}
            >
              <TabIcon id={item.id} active={tab === item.id} />
              {item.label}
            </button>
          ))}
          <Link
            href="/profile"
            className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-mute"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="9" cy="6.2" r="2.6" fill="none" stroke="#8B92A5" strokeWidth="1.4" />
              <path d="M3.8 14.4c.7-2.6 2.6-3.9 5.2-3.9s4.5 1.3 5.2 3.9" fill="none" stroke="#8B92A5" strokeWidth="1.4" />
            </svg>
            Profile
          </Link>
        </div>
      </nav>
    </div>
  );
}

function TabIcon({ id, active }: { id: Tab; active: boolean }) {
  const stroke = active ? "#00E38A" : "#8B93A7";
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {id === "explore" ? <circle cx="8" cy="8" r="4.5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "explore" ? <path d="M11.4 11.4 15 15" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "launch" ? <path d="M9 3.5v11M3.5 9h11" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "trade" ? <path d="M4 12.5 8 7.5l3 2.5 3-5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "earn" ? <rect x="3.5" y="5" width="11" height="8" rx="1.5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "burn" ? <path d="M9 3.5c2 2.2 3.5 3.6 3.5 6A3.5 3.5 0 0 1 5.5 9.5c0-1.4.7-2.4 1.6-3.4.3 1 .8 1.6 1.4 2 .2-1.6.4-3 .5-4.6Z" fill="none" stroke={stroke} strokeWidth="1.3" /> : null}
    </svg>
  );
}

function Stat({
  label,
  value,
  hint,
  variant = "tile",
  accent = false,
  pill,
}: {
  label: string;
  value: string;
  hint?: string;
  variant?: "tile" | "hero" | "metric";
  accent?: boolean;
  pill?: React.ReactNode;
}) {
  if (variant === "hero") {
    return (
      <div
        className={`group relative min-w-0 overflow-hidden rounded-xl border bg-card px-3.5 py-3 transition-colors duration-150 ${
          accent ? "border-[#00E38A]/20 hover:border-[#00E38A]/40" : "border-white/[0.07] hover:border-white/[0.16]"
        }`}
        style={{
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px -22px rgba(0,0,0,0.9)",
          backgroundImage: accent
            ? "linear-gradient(180deg, rgba(0,227,138,0.07) 0%, rgba(0,227,138,0) 70%)"
            : "linear-gradient(180deg, rgba(255,255,255,0.03) 0%, rgba(255,255,255,0) 70%)",
        }}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-x-3 top-0 h-px ${
            accent
              ? "bg-gradient-to-r from-transparent via-[#00E38A]/80 to-transparent"
              : "bg-gradient-to-r from-transparent via-white/20 to-transparent"
          }`}
        />
        <div className="truncate text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-400">{label}</div>
        <div className="tabular mt-1.5 truncate text-xl font-semibold tracking-tight text-white sm:text-2xl">{value}</div>
        {hint ? <div className="tabular mt-1 truncate text-[11px] text-zinc-500">{hint}</div> : null}
      </div>
    );
  }
  if (variant === "metric") {
    return (
      <div className="min-w-0 px-3 py-1.5">
        <div className="truncate text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-500">{label}</div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="tabular truncate text-sm font-semibold text-white">{value}</span>
          {pill}
        </div>
        {hint ? <div className="tabular mt-0.5 truncate text-[11px] text-zinc-500">{hint}</div> : null}
      </div>
    );
  }
  return (
    <div className="min-w-0 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="text-[11px] uppercase tracking-[0.06em] text-zinc-400">{label}</div>
      <div className="tabular mt-0.5 text-sm font-semibold text-white">{value}</div>
      {hint ? <div className="tabular mt-0.5 text-[11px] text-mute">{hint}</div> : null}
    </div>
  );
}

function ChangePill({ value }: { value: number }) {
  const tone =
    value > 0
      ? "border-[#00E38A]/25 bg-[#00E38A]/[0.12] text-[#00E38A]"
      : value < 0
        ? "border-rose-500/25 bg-rose-500/[0.12] text-rose-400"
        : "border-white/10 bg-white/[0.05] text-zinc-300";
  return (
    <span className={`tabular inline-flex shrink-0 items-center rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4 ${tone}`}>
      {formatPctChange(value)}
    </span>
  );
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "trending", label: "Trending" },
  { id: "newest", label: "New" },
  { id: "volume", label: "Top Volume" },
  { id: "tax", label: "Tax" },
];

function ExploreView({
  tokens,
  query,
  setQuery,
  filter,
  setFilter,
  tape,
  stats,
  watchlist,
  dividendsChecked,
  onToggleWatch,
  explorer,
  deployed,
  ready,
  feeRouter,
  onLaunch,
  onTrade,
}: {
  tokens: TokenRow[];
  query: string;
  setQuery: (v: string) => void;
  filter: Filter;
  setFilter: (v: Filter) => void;
  tape: TradeTapeItem[];
  stats: ProtocolStats & { volume24hUsdTotal?: number };
  watchlist: string[];
  dividendsChecked: boolean;
  onToggleWatch: (addr: string) => void;
  explorer: string;
  deployed: boolean;
  ready: boolean;
  feeRouter: FeeRouterState | null;
  onLaunch: () => void;
  onTrade: (addr: Address) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center" data-testid="explore-toolbar">
        <div
          className="flex min-w-0 max-w-full gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="tablist"
          aria-label="Token feed filters"
        >
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs transition-colors duration-150 ${
                filter === item.id
                  ? "border-[#00E38A] bg-[#00E38A] font-semibold text-[#05070B] shadow-[0_0_16px_rgba(0,227,138,0.18)]"
                  : "border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:bg-white/[0.06] hover:text-white"
              }`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 items-center gap-2 sm:ml-auto">
          <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none md:w-60 lg:w-72">
          <input
            data-token-search
            type="search"
            aria-label="Search tokens"
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-lg border border-white/[0.08] bg-[#080B10] pl-8 pr-9 text-sm text-ink outline-none transition-colors placeholder:text-zinc-500 focus:border-[#00E38A]/60 focus:ring-1 focus:ring-[#00E38A]/25 [&::-webkit-search-cancel-button]:hidden"
            placeholder="Search tokens..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (query) setQuery("");
                else e.currentTarget.blur();
              }
            }}
          />
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
            width="14"
            height="14"
            viewBox="0 0 16 16"
          >
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-line px-1.5 py-0.5 text-[11px] text-mute hover:text-ink"
              onClick={() => setQuery("")}
            >
              Clear
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-white/10 bg-white/[0.04] px-1.5 font-mono text-[11px] leading-5 text-zinc-400"
            >
              /
            </kbd>
          )}
        </div>
          <button
            type="button"
            onClick={onLaunch}
            className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover hover:shadow-cta-glow sm:px-3.5 sm:text-sm"
          >
            Launch Token
          </button>
        </div>
      </div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-[1fr_280px]">
        <section className="panel min-w-0 rounded-2xl p-2 sm:p-2.5">
          {!ready ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-3 py-10 text-center">
              <div className="text-sm font-medium">Reading live markets.</div>
              <p className="mt-1 text-sm text-mute">Loading tokens and counters from X Layer.</p>
            </div>
          ) : filter === "dividends" && !dividendsChecked ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-3 py-10 text-center">
              <div className="text-sm font-medium">Checking dividend tokens.</div>
              <p className="mt-1 text-sm text-mute">Reading HolderDividendPool fee recipients from X Layer.</p>
            </div>
          ) : tokens.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-3 py-10 text-center">
              <div className="text-sm font-medium">
                {filter === "watch"
                  ? "No watched tokens"
                  : filter === "tax"
                    ? "No tax tokens"
                    : filter === "dividends"
                      ? "No dividend tokens"
                      : query
                        ? "No matching tokens"
                        : "No tokens launched yet"}
              </div>
              <p className="mt-1 text-sm text-mute">
                {filter === "watch"
                  ? "Star a token to keep it on this list."
                  : filter === "tax"
                    ? "Tokens with an immutable extra transfer tax show up here."
                    : filter === "dividends"
                      ? "Tokens that send creator fees to a HolderDividendPool show up here."
                      : query
                        ? "Try another name, ticker, or contract address."
                        : deployed
                    ? "Be the first to launch a token on X Layer."
                    : "Awaiting deployment. Token count is 0."}
              </p>
              {deployed && !query && filter !== "watch" && filter !== "tax" && filter !== "dividends" ? (
                <button
                  type="button"
                  onClick={onLaunch}
                  className="mt-4 inline-flex h-8 items-center justify-center rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover hover:shadow-cta-glow sm:text-sm"
                >
                  Launch Token
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-1.5">
              {tokens.map((token) => {
                const meta = parseMetadata(token.metadataURI);
                const watched = watchlist.includes(token.address.toLowerCase());
                return (
                  <article key={token.address} data-testid="token-card" className="group min-w-0 rounded-xl border border-white/[0.07] bg-[#0E131B] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all duration-150 hover:-translate-y-[1px] hover:border-[#00E38A]/40 hover:bg-[#101620] hover:shadow-[0_8px_30px_rgba(0,0,0,0.45)]">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={38} />
                        <div className="min-w-0 flex-1">
                          <Link href={`/token/${token.address}`} data-testid="token-ticker" className="block min-w-0 truncate font-display text-[15px] font-semibold tracking-tight text-white hover:underline">
                            {token.name} <span className="text-mute">{token.symbol}</span>
                          </Link>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <span>
                              Creator <AddressLink address={token.creator} />
                            </span>
                            <CopyAddressButton
                              address={token.address}
                              label="CA"
                              showAddress
                              title={"Copy contract address " + token.address}
                              className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-mute transition-colors hover:border-hairline hover:text-ink"
                            />
                          </div>
                          {meta.description ? <p className="mt-1 line-clamp-2 text-sm text-mute">{meta.description}</p> : null}
                          {meta.twitter || meta.telegram || meta.website ? (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                              {meta.twitter ? <a className="text-cobalt hover:underline" href={meta.twitter} target="_blank" rel="noopener noreferrer">X</a> : null}
                              {meta.telegram ? <a className="text-cobalt hover:underline" href={meta.telegram} target="_blank" rel="noopener noreferrer">Telegram</a> : null}
                              {meta.website ? <a className="text-cobalt hover:underline" href={meta.website} target="_blank" rel="noopener noreferrer">Website</a> : null}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
                          aria-pressed={watched}
                          className={`rounded-lg border px-2 py-1 text-sm transition-colors ${watched ? "border-[#00E38A]/50 bg-[#00E38A]/10 text-[#00E38A]" : "border-white/[0.08] text-mute hover:border-white/20 hover:text-ink"}`}
                          onClick={() => onToggleWatch(token.address)}
                        >
                          ★
                        </button>
                        <button
                          data-testid="token-trade"
                          className="shrink-0 rounded-lg bg-cta px-3.5 py-1.5 text-sm font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover hover:shadow-[0_0_20px_rgba(0,227,138,0.22)]"
                          onClick={() => onTrade(token.address)}
                        >
                          Trade
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-mute">
                      <span className="text-ink">{token.quoteSymbol}</span>
                      <span>·</span>
                      <span>{token.extraTaxBps === 0 ? "0% Tax" : `${token.extraTaxBps / 100}% Immutable`}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <ShieldIcon />
                        LP Locked
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-2 overflow-hidden rounded-lg border border-white/[0.05] bg-black/20 py-0.5 sm:grid-cols-4 sm:divide-x sm:divide-white/[0.06] [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-white/[0.06] sm:[&>*:nth-child(n+3)]:border-t-0 [&>*:nth-child(2)]:border-l [&>*:nth-child(2)]:border-white/[0.06] [&>*:nth-child(4)]:border-l [&>*:nth-child(4)]:border-white/[0.06]">
                      <Stat
                        variant="metric"
                        label="Price"
                        value={formatUsdPrice(token.priceUsd)}
                        pill={token.priceChange24hPct !== null ? <ChangePill value={token.priceChange24hPct} /> : undefined}
                        hint={token.priceChange24hPct !== null ? undefined : `${formatQuote(token.price, 18, 8)} ${token.quoteSymbol}`}
                      />
                      <Stat
                        variant="metric"
                        label="Market cap"
                        value={formatUsdCompact(token.marketCapUsd)}
                        hint={`${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`}
                      />
                      <Stat
                        variant="metric"
                        label="24h Volume"
                        value={formatUsdVolume(token.volume24hUsd)}
                        hint={`${(token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0)} txns`}
                      />
                      <div data-testid="token-liquidity" className="min-w-0">
                        <Stat variant="metric" label="Liquidity" value={formatPoolLiquidity(token.liquidity)} />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
        <aside className="panel relative self-start overflow-hidden rounded-2xl" aria-label="Live trade tape">
          <span aria-hidden="true" className="absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/70 to-transparent" />
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-3">
            <h2 className="font-display text-sm font-semibold tracking-tight text-white">Live trade tape</h2>
            <span className="tabular text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-500">
              {tape.length ? `${tape.length} trades` : "Idle"}
            </span>
          </div>
          {tape.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <svg aria-hidden="true" className="mx-auto mb-3 text-[#00E38A]/70" width="72" height="22" viewBox="0 0 72 22" fill="none">
                <path d="M1 14h10l5-8 6 12 6-9 5 5h8l5-10 6 14 5-7 5 3h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div className="text-sm font-medium text-white">Tape idle</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">No trades yet. New buys and sells will show up here.</p>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.06] px-3.5 text-sm">
              {tape.map((item) => (
                <li key={`${item.txHash}-${item.kind}`} className="py-2.5" data-testid="trade-tape-row">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4 ${
                        item.kind === "buy"
                          ? "border-[#00E38A]/25 bg-[#00E38A]/[0.12] text-[#00E38A]"
                          : "border-rose-500/25 bg-rose-500/[0.12] text-rose-400"
                      }`}
                    >
                      {item.kind === "buy" ? "Buy" : "Sell"}
                    </span>
                    <span className={`tabular text-sm font-semibold ${item.kind === "buy" ? "text-[#00E38A]" : "text-rose-400"}`}>
                      {item.volumeUsd && item.volumeUsd > 0 ? formatUsdVolume(item.volumeUsd) : `${formatOkb(item.okb)} OKB`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                    <AddressLink address={item.trader} />
                    <span className="text-mute">·</span>
                    <a className="tabular text-xs text-cobalt hover:underline" href={`${explorer}/tx/${item.txHash}`} target="_blank" rel="noopener noreferrer">
                      {shortAddr(item.txHash)}
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
      <p className="tabular px-1 text-[11px] text-zinc-500" data-testid="explore-stats-strip" aria-label="Protocol stats">
        {ready
          ? `${stats.tokensLaunched} Tokens · ${formatUsdVolume(stats.volume24hUsdTotal ?? tokens.reduce((sum, t) => sum + (Number(t.volume24hUsd) || 0), 0))} 24h Vol`
          : "Loading live stats…"}
      </p>
    </div>
  );
}

function LaunchView({
  account,
  walletClient,
  provider,
  chainKey,
  deployed,
  snapshotUsdPrices,
  setStatus,
  onLaunched,
}: {
  account: `0x${string}` | null;
  walletClient: WalletClient | null;
  provider: EthereumProvider | null;
  chainKey: ChainKey;
  deployed: boolean;
  snapshotUsdPrices: Record<string, number>;
  setStatus: (v: string) => void;
  onLaunched: () => void;
}) {
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [website, setWebsite] = useState("");
  const [feeRecipient, setFeeRecipient] = useState("");
  const [holderDividends, setHolderDividends] = useState(false);
  const [launchSalt, setLaunchSalt] = useState<`0x${string}` | "">("");
  const [vanitySaltChosen, setVanitySaltChosen] = useState(false);
  const [predictedPool, setPredictedPool] = useState("");
  const [devBuy, setDevBuy] = useState("");
  const [preset, setPreset] = useState<number>(DEFAULT_MC_PRESET);
  const [quoteId, setQuoteId] = useState("OKB");
  const [taxBps, setTaxBps] = useState(0);
  const [usdPrices, setUsdPrices] = useState<Record<string, number>>(() => mergeUsdPrices(fallbackUsdPrices(), snapshotUsdPrices));
  const quoteAsset = QUOTE_ASSETS.find((item) => item.id === quoteId) ?? QUOTE_ASSETS[0];
  const session = useWalletSession();
  const [fieldErrors, setFieldErrors] = useState<LaunchFieldErrors>({});
  const [note, setNote] = useState<ActionNote>(null);
  const [launching, setLaunching] = useState(false);
  const launchLock = useRef(false);
  /** A launch that was broadcast but not confirmed yet. While set, Launch only re-checks it and never sends another. */
  const pendingLaunch = useRef<string | null>(null);
  const fieldRefs = useRef<Partial<Record<LaunchField, HTMLElement | null>>>({});

  function currentForm(): LaunchFormInput {
    return { name, symbol, image, description, twitter, telegram, website, feeRecipient, holderDividends, devBuy, quote: quoteAsset };
  }

  /** Clears a field's red error as soon as the user fixes it. */
  function clearFixedError(field: LaunchField, patch: Partial<LaunchFormInput>) {
    if (!fieldErrors[field]) return;
    const next = validateLaunchForm({ ...currentForm(), ...patch });
    if (!next[field]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        if (countLaunchErrors(copy) === 0) setNote((n) => (n?.tone === "error" && /above/.test(n.message) ? null : n));
        return copy;
      });
    }
  }

  useEffect(() => {
    setUsdPrices((prev) => mergeUsdPrices(prev, snapshotUsdPrices));
  }, [snapshotUsdPrices]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await fetchLaunchSnapshot(chainKey);
        if (!cancelled) {
          setUsdPrices((prev) => mergeUsdPrices(prev, mergeUsdPrices(snapshot.quoteUsdPrices, pricesFromTokens(snapshot.tokens))));
        }
      } catch {
        /* keep snapshot seed */
      }
      try {
        const prices = await readQuoteUsdPrices(chainKey);
        if (!cancelled) setUsdPrices((prev) => mergeUsdPrices(prev, prices));
      } catch {
        /* missing quotes stay unlabeled in USD */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chainKey]);

  useEffect(() => {
    if (!holderDividends) {
      setPredictedPool("");
      return;
    }
    if (!launchSalt) {
      setLaunchSalt(
        `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")}` as `0x${string}`,
      );
      return;
    }
    const cleanName = sanitizeLaunchText(name, 32);
    const cleanSymbol = sanitizeLaunchText(symbol, 12);
    if (!account || !cleanName || !cleanSymbol || !holderDividendFactoryReady()) {
      setPredictedPool("");
      return;
    }
    let cancelled = false;
    predictLaunchDividendPool(chainKey, account, cleanName, cleanSymbol, launchSalt)
      .then((result) => {
        if (!cancelled) setPredictedPool(result?.pool ?? "");
      })
      .catch(() => {
        if (!cancelled) setPredictedPool("");
      });
    return () => {
      cancelled = true;
    };
  }, [holderDividends, launchSalt, account, name, symbol, chainKey]);

  async function submit() {
    if (launchLock.current) return;
    if (pendingLaunch.current) {
      const pending = pendingLaunch.current;
      launchLock.current = true;
      setLaunching(true);
      setNote({ tone: "info", message: "Checking whether your earlier launch was confirmed…" });
      try {
        const receipt = await withTimeout(
          getPublicClient(chainKey).getTransactionReceipt({ hash: pending as never }).catch((err: unknown) => {
            if (err instanceof Error && /not.*found|could not be found/i.test(err.message + " " + String((err as { name?: string }).name ?? ""))) return null;
            throw err;
          }),
          READ_TIMEOUT_MS,
        );
        if (!receipt) {
          setNote({ tone: "error", message: "Your earlier launch (" + pending.slice(0, 10) + "…) is still waiting to be confirmed. No new launch was sent. Check it in your wallet or on the X Layer explorer." });
        } else if (receipt.status === "success") {
          pendingLaunch.current = null;
          setNote({ tone: "success", message: "Your earlier launch was confirmed. Your token is live on X Layer." });
          onLaunched();
        } else {
          pendingLaunch.current = null;
          setNote({ tone: "error", message: "Your earlier launch failed on X Layer, so no token was created. You can launch again." });
        }
      } catch {
        setNote({ tone: "error", message: "Couldn't check your earlier launch (" + pending.slice(0, 10) + "…) right now. No new launch was sent. Try checking again in a moment." });
      } finally {
        launchLock.current = false;
        setLaunching(false);
      }
      return;
    }

    // 1. Disconnected visitors are asked to connect before field errors.
    if (!walletClient || !account || !provider) {
      setNote({ tone: "error", message: "Connect a wallet to launch your token." });
      session.openLogin();
      return;
    }

    // 2. Check the form itself, before any chain step.
    const errors = validateLaunchForm(currentForm());
    const firstBad = firstLaunchErrorField(errors);
    if (firstBad) {
      setFieldErrors(errors);
      const count = countLaunchErrors(errors);
      setNote({
        tone: "error",
        message: count === 1 ? "Fix the field marked in red above, then launch again." : "Fix the " + count + " fields marked in red above, then launch again.",
      });
      revealField(fieldRefs.current[firstBad]);
      return;
    }
    setFieldErrors({});

    // 3. Network checks, reported right under the button.
    if (!deployed) {
      setNote({ tone: "error", message: "Launching is paused until the network is ready. Try again in a moment." });
      return;
    }

    launchLock.current = true;
    setLaunching(true);
    setNote({ tone: "info", message: "Checking your wallet and balance…" });
    let launchSentHash: string | null = null;
    let approvalSent = false;
    try {
      try {
        await withTimeout(assertSelectedChain(provider, chainKey), READ_TIMEOUT_MS);
      } catch (err) {
        if (err instanceof Error && /Switch the wallet/i.test(err.message)) {
          throw new Error("Switch your wallet to X Layer (chain 196) and try again.");
        }
        throw err;
      }
      const cleanName = sanitizeLaunchText(name, 32);
      const cleanSymbol = sanitizeLaunchText(symbol, 12);
      let salt = (launchSalt ||
        ("0x" + Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")) as `0x${string}`) as `0x${string}`;
      let recipient = feeRecipient.trim() ? assertAddress(feeRecipient.trim(), "Fee recipient") : "0x0000000000000000000000000000000000000000";
      if (holderDividends) {
        if (!holderDividendFactoryReady()) {
          throw new Error("Holder dividends are not available on this network yet. Turn off holder dividends to launch.");
        }
        recipient = HOLDER_DIVIDEND_FACTORY_ADDRESS as `0x${string}`;
      }
      const metadataURI = encodeMetadata({ description, image, twitter, telegram, website });
      const buyAmount = devBuy.trim()
        ? quoteAsset.kind === "okb"
          ? parseQuoteUnits(devBuy, 18)
          : parseQuoteUnits(devBuy, quoteAsset.decimals)
        : 0n;
      const value = parseOkb(LAUNCH_FEE_OKB) + (quoteAsset.kind === "okb" ? buyAmount : 0n);
      const client = getPublicClient(chainKey);
      const balance = await withTimeout(client.getBalance({ address: account }), READ_TIMEOUT_MS);
      if (balance < value) {
        throw new Error(
          quoteAsset.kind === "okb" && buyAmount > 0n
            ? "You need " + LAUNCH_FEE_OKB + " OKB for the launch fee, plus your initial buy and gas. Add OKB to your wallet."
            : "You need " + LAUNCH_FEE_OKB + " OKB plus gas to launch. Add OKB to your wallet.",
        );
      }
      if (quoteAsset.kind !== "okb" && buyAmount > 0n) {
        const quoteBal = (await withTimeout(
          client.readContract({ address: quoteAsset.address, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
          READ_TIMEOUT_MS,
        )) as bigint;
        if (quoteBal < buyAmount) throw new Error("You don't have enough " + quoteAsset.symbol + " for that initial buy. Lower it or add " + quoteAsset.symbol + ".");
        const currentAllowance = (await withTimeout(
          client.readContract({
            address: quoteAsset.address,
            abi: erc20Abi,
            functionName: "allowance",
            args: [account, LAUNCHPAD_ADDRESS as Address],
          }),
          READ_TIMEOUT_MS,
        )) as bigint;
        if (currentAllowance < buyAmount) {
          if (currentAllowance > 0n) {
            setNote({ tone: "info", message: "Reset the old " + quoteAsset.symbol + " approval in your wallet." });
            const resetGas = await withTimeout(bufferedContractGas(client, {
              account,
              address: quoteAsset.address,
              abi: erc20Abi,
              functionName: "approve",
              args: [LAUNCHPAD_ADDRESS as Address, 0n],
            }), READ_TIMEOUT_MS);
            const resetHash = await waitForWallet(walletClient.writeContract({
              account,
              chain: viemChainFor(chainKey),
              address: quoteAsset.address,
              abi: erc20Abi,
              functionName: "approve",
              args: [LAUNCHPAD_ADDRESS as Address, 0n],
              gas: resetGas,
            }), () => setNote({ tone: "info", message: "Still waiting for your wallet to confirm the approval. Don't start the launch again." }));
            approvalSent = true;
            await waitForWallet(waitForSuccessfulReceipt(client, resetHash, "Approval reset"), () => setNote({ tone: "info", message: "The approval was sent. Still waiting for X Layer to confirm it…" }));
            approvalSent = false;
          }
          setNote({ tone: "info", message: "Approve " + quoteAsset.symbol + " in your wallet so the launch can use your initial buy." });
          const approveGas = await withTimeout(bufferedContractGas(client, {
            account,
            address: quoteAsset.address,
            abi: erc20Abi,
            functionName: "approve",
            args: [LAUNCHPAD_ADDRESS as Address, buyAmount],
          }), READ_TIMEOUT_MS);
          const approveHash = await waitForWallet(walletClient.writeContract({
            account,
            chain: viemChainFor(chainKey),
            address: quoteAsset.address,
            abi: erc20Abi,
            functionName: "approve",
            args: [LAUNCHPAD_ADDRESS as Address, buyAmount],
            gas: approveGas,
          }), () => setNote({ tone: "info", message: "Still waiting for your wallet to confirm the approval. Don't start the launch again." }));
          approvalSent = true;
          await waitForWallet(waitForSuccessfulReceipt(client, approveHash, "Approval"), () => setNote({ tone: "info", message: "The approval was sent. Still waiting for X Layer to confirm it…" }));
          approvalSent = false;
        }
      }
      const launchArgs = [
        cleanName,
        cleanSymbol,
        metadataURI,
        recipient,
        preset,
        salt,
        buyAmount > 0n ? 1n : 0n,
        quoteAsset.address,
        taxBps,
        quoteAsset.kind === "okb" ? 0n : buyAmount,
      ] as const;
      setNote({ tone: "info", message: "Checking the launch with the network…" });
      try {
        await withTimeout(preflightContract(client, {
          account,
          address: LAUNCHPAD_ADDRESS as Address,
          abi: launchpadAbi,
          functionName: "launchQuoted",
          args: launchArgs,
          value,
        }), READ_TIMEOUT_MS);
      } catch (err) {
        // The preflight wraps the revert reason in a plain Error, so re-simulate to read the raw chain error.
        let raw: unknown = err;
        try {
          await withTimeout(client.simulateContract({
            account,
            address: LAUNCHPAD_ADDRESS as Address,
            abi: launchpadAbi,
            functionName: "launchQuoted",
            args: launchArgs,
            value,
          }), READ_TIMEOUT_MS);
        } catch (simErr) {
          raw = simErr;
        }
        const plain = plainActionError(raw, "", quoteAsset.symbol);
        throw new Error(plain || plainActionError(err, "The launch would fail on X Layer right now. Nothing was sent. Try again in a moment.", quoteAsset.symbol));
      }
      setNote({ tone: "info", message: "Confirm the launch in your wallet." });
      const gas = await withTimeout(bufferedContractGas(client, {
        account,
        address: LAUNCHPAD_ADDRESS as Address,
        abi: launchpadAbi,
        functionName: "launchQuoted",
        args: launchArgs,
        value,
      }), READ_TIMEOUT_MS);
      const hash = await waitForWallet(walletClient.writeContract({
        account,
        chain: viemChainFor(chainKey),
        address: LAUNCHPAD_ADDRESS as Address,
        abi: launchpadAbi,
        functionName: "launchQuoted",
        args: launchArgs,
        value,
        gas,
      }), () => setNote({ tone: "info", message: "Still waiting for your wallet. Confirm or reject the launch there. Don't start it again." }));
      launchSentHash = hash;
      pendingLaunch.current = hash;
      setNote({ tone: "info", message: "Launch sent. Waiting for X Layer to confirm it…" });
      await waitForWallet(waitForSuccessfulReceipt(getPublicClient(chainKey), hash, "Transaction"), () => setNote({ tone: "info", message: "Launch sent. X Layer is taking longer than usual to confirm it. Don't launch again." }));
      pendingLaunch.current = null;
      setNote({ tone: "success", message: "Your token is live on X Layer." });
      setStatus("");
      onLaunched();
    } catch (err) {
      if (launchSentHash) {
        // The launch was broadcast. It may still confirm, so never say it failed or invite a retry.
        setNote({
          tone: "error",
          message: isRevertError(err)
            ? ((pendingLaunch.current = null), "The launch transaction failed on X Layer, so no token was created. You can try again.")
            : "Your launch was sent but X Layer hasn't confirmed it yet. It may still go through. Check transaction " + launchSentHash.slice(0, 10) + "… in your wallet or on the X Layer explorer before launching again, so you don't launch twice.",
        });
      } else if (approvalSent) {
        setNote({ tone: "error", message: "Your " + quoteAsset.symbol + " approval was sent but hasn't been confirmed yet. Wait a moment, then launch again." });
      } else {
        setNote({ tone: "error", message: plainActionError(err, "The launch failed. Nothing was created. Try again.", quoteAsset.symbol) });
      }
    } finally {
      launchLock.current = false;
      setLaunching(false);
    }
  }

  let previewImage = "";
  try {
    previewImage = sanitizeUrl(image);
  } catch {
    previewImage = "";
  }
  const presetMeta = quoteAsset.presets.find((item) => item.id === preset) ?? quoteAsset.presets[0];
  const quoteUsd = usdPrices[quoteAsset.id] ?? fallbackUsdPrices()[quoteAsset.id] ?? 0;
  const presetLabel = startingMcLabel(quoteAsset, presetMeta.amount, quoteUsd);

  return (
    <div className="grid gap-4 pb-8 lg:grid-cols-2">
      <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
        <span aria-hidden="true" className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/60 to-transparent" />
        <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">Launch a token</h2>
        <p className="tabular mb-4 mt-1.5 text-sm text-mute">
          1B fixed supply · 100% LP permanently locked · {LAUNCH_FEE_OKB} OKB fee
        </p>
        <div className="grid gap-3">
          <Field label="Name" value={name} onChange={(v) => { setName(v); clearFixedError("name", { name: v }); }} error={fieldErrors.name} inputRef={(el) => { fieldRefs.current.name = el; }} fieldId="launch-name" />
          <Field label="Ticker" value={symbol} onChange={(v) => { setSymbol(v); clearFixedError("symbol", { symbol: v }); }} error={fieldErrors.symbol} inputRef={(el) => { fieldRefs.current.symbol = el; }} fieldId="launch-symbol" />
          <Field label="Artwork URL" value={image} onChange={(v) => { setImage(v); clearFixedError("image", { image: v }); }} error={fieldErrors.image} inputRef={(el) => { fieldRefs.current.image = el; }} fieldId="launch-image" />
          <label className="text-sm text-mute">
            Description
            <textarea
              ref={(el) => { fieldRefs.current.description = el; }}
              id="launch-description"
              aria-invalid={fieldErrors.description ? true : undefined}
              aria-describedby={fieldErrors.description ? "launch-description-error" : undefined}
              className={"mt-1 w-full rounded-xl border px-3 py-2 text-ink outline-none transition-colors " + (fieldErrors.description ? "border-sell focus:border-sell focus:ring-1 focus:ring-sell/30" : "border-white/[0.08] focus:border-[#00E38A]/60 focus:ring-1 focus:ring-[#00E38A]/25")}
              rows={3}
              value={description}
              onChange={(e) => { setDescription(e.target.value); clearFixedError("description", { description: e.target.value }); }}
            />
            {fieldErrors.description ? <span id="launch-description-error" className="mt-1 block text-xs text-sell">{fieldErrors.description}</span> : null}
          </label>
          <Field label="X profile URL" value={twitter} onChange={(v) => { setTwitter(v); clearFixedError("twitter", { twitter: v }); }} error={fieldErrors.twitter} inputRef={(el) => { fieldRefs.current.twitter = el; }} fieldId="launch-twitter" />
          <Field label="Telegram" value={telegram} onChange={(v) => { setTelegram(v); clearFixedError("telegram", { telegram: v }); }} error={fieldErrors.telegram} inputRef={(el) => { fieldRefs.current.telegram = el; }} fieldId="launch-telegram" />
          <Field label="Website" value={website} onChange={(v) => { setWebsite(v); clearFixedError("website", { website: v }); }} error={fieldErrors.website} inputRef={(el) => { fieldRefs.current.website = el; }} fieldId="launch-website" />
          <div className="scroll-mb-32 space-y-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-5">
            <button
              type="button"
              role="switch"
              aria-checked={holderDividends}
              aria-label="Send 100% of Creator Fees to Token Holders"
              onClick={() => setHolderDividends((value) => !value)}
              className="flex w-full items-center justify-between gap-4 text-left"
            >
              <span className="text-sm font-medium text-ink">Send 100% of Creator Fees to Token Holders</span>
              <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${holderDividends ? "bg-[#00E38A]" : "bg-white/10"}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-paper transition ${holderDividends ? "left-5" : "left-0.5"}`} />
              </span>
            </button>
            {holderDividends ? (
              <p className="text-sm leading-relaxed text-mute">Fee sharing: 100% of creator fees go to holders automatically, just for holding. Paid in rounds based on how much and how long each holder holds. No staking needed.</p>
            ) : null}
          </div>
          {holderDividends ? null : (
            <div className="scroll-mb-32">
              <label className="text-sm text-mute">
                Creator fee recipient (optional)
                <input
                  ref={(el) => { fieldRefs.current.feeRecipient = el; }}
                  id="launch-fee-recipient"
                  aria-invalid={fieldErrors.feeRecipient ? true : undefined}
                  className={"mt-1 w-full rounded-xl border px-3 py-2 text-ink outline-none transition-colors " + (fieldErrors.feeRecipient ? "border-sell focus:border-sell focus:ring-1 focus:ring-sell/30" : "border-white/[0.08] focus:border-[#00E38A]/60 focus:ring-1 focus:ring-[#00E38A]/25")}
                  placeholder="0x... X Layer wallet address"
                  value={feeRecipient}
                  onChange={(e) => { setFeeRecipient(e.target.value); clearFixedError("feeRecipient", { feeRecipient: e.target.value }); }}
                  aria-describedby={fieldErrors.feeRecipient ? "launch-fee-recipient-error" : "fee-recipient-help"}
                />
              </label>
              {fieldErrors.feeRecipient ? <p id="launch-fee-recipient-error" className="mt-1 text-xs text-sell">{fieldErrors.feeRecipient}</p> : null}
              <p id="fee-recipient-help" className="mt-1 text-xs text-mute">
                Wallet address (0x...) that receives the creator fees. Leave blank to use your connected wallet.
              </p>
            </div>
          )}
          <div className="text-sm text-mute">
            Pair With
            <div className="mt-2 grid gap-3">
              {QUOTE_GROUPS.map((group) => (
                <div key={group.id}>
                  <div className="mb-1.5 text-[11px] uppercase tracking-[0.16em] text-mute">{group.label}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUOTE_ASSETS.filter((item) => item.group === group.id).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setQuoteId(item.id);
                          setPreset(0);
                        }}
                        className={`rounded-full border px-2.5 py-1.5 text-xs ${quoteId === item.id ? "border-cta bg-cta hover:bg-cta-hover text-cta-ink" : "border-line text-mute hover:text-ink"}`}
                      >
                        {item.group === "equities" ? `${item.ticker} · ${item.symbol}` : item.symbol}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="text-sm text-mute">
            Tax
            <div className="mt-2 flex items-center justify-between gap-3">
              <input
                type="range"
                min={0}
                max={500}
                step={100}
                value={taxBps}
                aria-label="Tax"
                className="h-1.5 w-full accent-[#00E38A]"
                onChange={(e) => setTaxBps(Number(e.target.value))}
              />
              <span className="tabular shrink-0 text-sm text-ink">{taxBps / 100}%</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {TAX_PRESETS.map((item) => (
                <button
                  key={item.bps}
                  type="button"
                  aria-label={`Tax ${item.label}`}
                  onClick={() => setTaxBps(item.bps)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs ${taxBps === item.bps ? "border-cta bg-cta hover:bg-cta-hover text-cta-ink" : "border-line text-mute"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs">Locked permanently at launch · max 5%</p>
          </div>
          <div className="text-sm text-mute">
            Starting market cap
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {quoteAsset.presets.map((item) => {
                const label = startingMcLabel(quoteAsset, item.amount, quoteUsd);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid="launch-preset"
                    onClick={() => setPreset(item.id)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${preset === item.id ? "border-[#00E38A]/60 bg-[#00E38A]/[0.08] shadow-[0_0_18px_rgba(0,227,138,0.10)]" : "border-white/[0.08] bg-white/[0.02] text-mute hover:border-white/20"}`}
                  >
                    <div className="tabular text-sm text-ink">{label}</div>
                  </button>
                );
              })}
            </div>
          </div>
          <Field label={quoteAsset.kind === "okb" ? "Initial buy in OKB (optional)" : `Initial buy in ${quoteAsset.symbol} (optional)`} value={devBuy} onChange={(v) => { setDevBuy(v); clearFixedError("devBuy", { devBuy: v }); }} error={fieldErrors.devBuy} inputRef={(el) => { fieldRefs.current.devBuy = el; }} fieldId="launch-dev-buy" />
          <div className="flex flex-wrap gap-1.5">
            {(quoteAsset.kind === "okb" ? ["0", "0.1", "0.5", "1"] : ["0"]).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => { const v = value === "0" ? "" : value; setDevBuy(v); clearFixedError("devBuy", { devBuy: v }); }}
                className={`rounded-lg border px-2.5 py-1 text-xs tabular ${((value === "0" && !devBuy) || devBuy === value) ? "border-emerald text-emerald" : "border-line text-mute"}`}
              >
                {value} {quoteAsset.symbol}
              </button>
            ))}
          </div>
          <VanitySaltMiner
            chainKey={chainKey}
            creator={account}
            tokenName={name}
            tokenSymbol={symbol}
            currentSalt={launchSalt}
            onSaltMined={(salt) => {
              setVanitySaltChosen(true);
              setLaunchSalt(salt);
            }}
          />
        </div>
        <button
          type="button"
          data-testid="launch-submit"
          disabled={launching}
          aria-busy={launching}
          className="mt-4 w-full scroll-mb-32 rounded-xl bg-cta px-3 py-2.5 text-sm font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover hover:shadow-[0_0_20px_rgba(0,227,138,0.22)] disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => void submit()}
        >
          {launching ? "Launching…" : "Launch token"}
        </button>
        <div className="mb-2">
          <ActionFeedback note={note} testId="launch-feedback" />
        </div>
        {!deployed ? <p className="mt-2 mb-4 text-sm text-mute">Launching is paused until the network is ready.</p> : null}
      </section>
      <aside className="panel relative self-start overflow-hidden rounded-2xl p-4 sm:p-5">
        <span aria-hidden="true" className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent" />
        <h2 className="mb-3 font-display text-base font-semibold text-white">Token card preview</h2>
        <div className="rounded-2xl border border-white/[0.07] bg-[#0E131B] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
          <div className="flex items-center gap-2">
            {previewImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewImage} alt="" className="h-10 w-10 rounded-xl border border-line object-cover" />
            ) : (
              <TokenAvatar symbol={symbol || "TKN"} />
            )}
            <div>
              <div className="font-display font-medium">{name || "Token name"}</div>
              <div className="text-sm text-mute">{symbol || "TICKER"}</div>
            </div>
          </div>
          <p className="mt-2 text-sm text-mute">{description || "Description appears here."}</p>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
            <Stat label="Starting MC" value={presetLabel} />
            <Stat label="Pair" value={`${quoteAsset.symbol} · 1%`} />
          </div>
          <div className="mt-2 text-sm text-ink">{`Transfer tax: ${taxBps / 100}% (locked forever)`}</div>
          <div className="mt-2 text-xs text-mute">
            Fee recipient: {holderDividends ? "Holders (paid automatically)" : feeRecipient || account || "connected wallet"}
          </div>
          <div className="mt-1 inline-flex items-center gap-1 text-xs text-emerald">
            <ShieldIcon />
            LP locked from block 1
          </div>
        </div>
      </aside>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  error,
  inputRef,
  fieldId,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  inputRef?: (el: HTMLInputElement | null) => void;
  fieldId?: string;
}) {
  const errorId = fieldId ? fieldId + "-error" : undefined;
  return (
    <label className="text-sm text-mute">
      {label}
      <input
        ref={inputRef}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error && errorId ? errorId : undefined}
        className={"mt-1 w-full rounded-xl border px-3 py-2 text-ink outline-none transition-colors " + (error ? "border-sell focus:border-sell focus:ring-1 focus:ring-sell/30" : "border-white/[0.08] focus:border-[#00E38A]/60 focus:ring-1 focus:ring-[#00E38A]/25")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? <span id={errorId} className="mt-1 block text-xs text-sell">{error}</span> : null}
    </label>
  );
}

function TradeView({
  token,
  tokens,
  setSelected,
  account,
  walletClient,
  provider,
  chainKey,
  tape,
  deployed,
  setStatus,
  onDone,
}: {
  token: TokenRow | null;
  tokens: TokenRow[];
  setSelected: (v: Address) => void;
  account: `0x${string}` | null;
  walletClient: WalletClient | null;
  provider: EthereumProvider | null;
  chainKey: ChainKey;
  tape: TradeTapeItem[];
  deployed: boolean;
  setStatus: (v: string) => void;
  onDone: () => void;
}) {
  const wallet = useWalletSession();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("0.1");
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [slippage, setSlippage] = useState("1");
  const [quote, setQuote] = useState(0n);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [hopQuotePerOkb, setHopQuotePerOkb] = useState<bigint | null>(null);
  const [poolSpot, setPoolSpot] = useState<{ sqrtPriceX96: bigint; tokenIsToken0: boolean } | null>(null);
  const [tokenBalance, setTokenBalance] = useState(0n);
  const [holders, setHolders] = useState<{ address: Address; balance: bigint }[]>([]);
  const [market, setMarket] = useState<TokenMarketPayload | null>(null);
  const [payWithOkb, setPayWithOkb] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<TradeFeedback | null>(null);
  const chain = CHAINS[chainKey];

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
      readPoolSpotPrice(chainKey, token.pool, token.address)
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
  }, [token, chainKey]);

  // Spot rate of the OKB <-> quote leg(s), so price impact can be shown on the OKB multi-hop route.
  useEffect(() => {
    if (!token || !useHop) {
      setHopQuotePerOkb(null);
      return;
    }
    let cancelled = false;
    const refresh = () =>
      readHopSpotQuotePerOkb(chainKey, token.quote)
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
  }, [token, useHop, chainKey]);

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
    if (!token) {
      setHolders([]);
      setMarket(null);
      setTokenBalance(0n);
      return;
    }
    setMarket(null);
    readHolders(chainKey, token.address, [token.pool, token.creator, token.feeRecipient]).then(setHolders).catch(() => setHolders([]));
    let cancelled = false;
    fetch(`/api/token/${token.address}/market?chain=${chainKey}&timeframe=5m`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: TokenMarketPayload | null) => {
        if (!cancelled && payload) setMarket(payload);
      })
      .catch(() => {
        if (!cancelled) setMarket(null);
      });
    if (!account) {
      setTokenBalance(0n);
    } else {
      getPublicClient(chainKey)
        .readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [account] })
        .then((bal) => setTokenBalance(bal as bigint))
        .catch(() => setTokenBalance(0n));
    }
    return () => {
      cancelled = true;
    };
  }, [chainKey, token, account]);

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
      chainKey,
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
  }, [amount, side, token, chain.wokb, chainKey, effectivePayWithOkb, inputDecimals]);

  async function trade() {
    if (submitting) return;
    if (!deployed || !token) {
      const msg = "Market is still loading. Try again in a moment.";
      setFeedback({ tone: "error", message: msg });
      setStatus(msg);
      return;
    }
    if (!walletClient || !account || !provider) {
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
      const currentChain = await readChainId(provider).catch(() => null);
      if (currentChain !== chain.id) {
        setFeedback({ tone: "info", message: `Switching wallet to ${chain.name} (${chain.id})…` });
        if (wallet.authMode === "privy") {
          await wallet.switchChain(chainKey);
        } else {
          await ensureSelectedChain(provider, chainKey);
        }
        await assertSelectedChain(provider, chainKey);
      }
      setFeedback({ tone: "info", message: "Fetching live quote…" });
      let liveQuote = 0n;
      try {
        liveQuote = await quoteTrade({
          chainKey,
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
        chainKey,
        walletClient,
        account,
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
      onDone();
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
  const priceImpact = priceImpactBps !== null ? `${(priceImpactBps / 100).toFixed(2)}%` : "n/a";
  const highPriceImpact = priceImpactBps !== null && priceImpactBps > HIGH_PRICE_IMPACT_BPS;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <section className="panel rounded-2xl p-3">
        <select
          className="mb-3 max-w-full rounded-xl border border-line px-2 py-2 text-sm"
          value={token?.address || ""}
          onChange={(e) => {
            setSelected(e.target.value as Address);
            setFeedback(null);
          }}
        >
          {tokens.length === 0 ? <option value="">No tokens</option> : null}
          {tokens.map((t) => (
            <option key={t.address} value={t.address}>
              {t.symbol} {shortAddr(t.address)}
            </option>
          ))}
        </select>
        {!token ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-3 py-10 text-center">
            <div className="text-sm font-medium">No token selected</div>
            <p className="mt-1 text-sm text-mute">{deployed ? "Launch a token to start trading." : "Awaiting deployment."}</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <TokenAvatar symbol={token.symbol} address={token.address} />
              <div>
                <h2 className="text-base font-semibold">
                  <Link href={`/token/${token.address}`} className="hover:underline">
                    {token.name} <span className="text-mute">{token.symbol}</span>
                  </Link>
                </h2>
                <div className="text-xs">
                  Creator <AddressLink address={token.creator} />
                </div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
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
            </div>
          </>
        )}
        <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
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
        {token && isNonOkb ? (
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
          {side === "buy" ? (effectivePayWithOkb || !token || quoteKind(token.quote) === "okb" ? "OKB amount" : `${token.quoteSymbol} amount`) : "Token amount"}
          <input
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={amountInvalid || undefined}
            className={"mt-1 w-full rounded border px-3 py-2 text-ink " + (amountInvalid ? "border-sell" : "border-line")}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setAmountInvalid(false);
              if (feedback?.tone === "error") setFeedback(null);
            }}
          />
        </label>
        {side === "buy" ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {["0.1", "0.5", "1", "5"].map((value) => (
              <button
                key={value}
                type="button"
                className="rounded border border-line px-2.5 py-1 text-xs tabular text-mute hover:border-hairline hover:text-ink"
                onClick={() => setAmount(value)}
              >
                {value} {effectivePayWithOkb || !token || quoteKind(token.quote) === "okb" ? "OKB" : token.quoteSymbol}
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[25, 50, 75, 100].map((pct) => (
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
            <span className="self-center text-xs tabular text-mute">Balance {formatTokens(tokenBalance)}</span>
          </div>
        )}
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
        <div className="mt-3 space-y-1.5 rounded-xl border border-line bg-raised px-3 py-2 text-sm tabular">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <span className="text-mute">
              {token && token.extraTaxBps > 0 ? `You receive (est., after ${token.extraTaxBps / 100}% tax)` : "You receive (est.)"}
            </span>
            <span data-testid="quote-output">
              {quoteError
                ? "Unavailable"
                : side === "buy"
                  ? `${formatTokens(quote)}${token ? ` ${token.symbol}` : ""}`
                  : `${formatQuote(quote, effectivePayWithOkb || !token || quoteKind(token.quote) === "okb" ? 18 : token.quoteDecimals)} ${effectivePayWithOkb || !token || quoteKind(token.quote) === "okb" ? "OKB" : token.quoteSymbol}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-mute">
            <span>Price impact: {priceImpact}</span>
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
              ? (token ? `Buy ${token.symbol}` : "Buy token")
              : (token ? `Sell ${token.symbol}` : "Sell token")}
        </button>
        <TradeFeedbackBanner feedback={feedback} explorer={chain.explorer} />
      </section>
      <aside className="rounded border border-line bg-card p-3">
        <h2 className="mb-2 text-sm font-semibold">Holders</h2>
        {(market?.holders.length ?? 0) > 0 ? (
          <ul className="space-y-1 text-sm">
            {market!.holders.slice(0, 10).map((h) => (
              <li key={h.address} className="flex justify-between gap-2">
                <AddressLink address={h.address} />
                <span className="tabular">{h.pct.toFixed(2)}%</span>
              </li>
            ))}
          </ul>
        ) : holders.length === 0 ? (
          <p className="text-sm text-mute">No holders yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {holders.map((h) => (
              <li key={h.address} className="flex justify-between gap-2">
                <AddressLink address={h.address} />
                <span className="tabular">{formatTokens(h.balance)}</span>
              </li>
            ))}
          </ul>
        )}
        <h2 className="mb-2 mt-4 text-sm font-semibold">Recent trades</h2>
        {(market?.trades.length ?? 0) > 0 ? (
          market!.trades.slice(0, 8).map((item) => (
            <div key={`${item.txHash}-${item.kind}`} className="text-sm">
              <div className={`tabular ${item.kind === "buy" ? "text-emerald" : "text-sell"}`}>
                {item.kind} {formatUsdVolume(item.volumeUsd)}
              </div>
              <AddressLink address={item.trader} />
            </div>
          ))
        ) : tape.filter((item) => !token || item.token.toLowerCase() === token.address.toLowerCase()).length === 0 ? (
          <p className="text-sm text-mute">No trades yet.</p>
        ) : (
          tape
            .filter((item) => !token || item.token.toLowerCase() === token.address.toLowerCase())
            .slice(0, 8)
            .map((item) => (
            <div key={`${item.txHash}-${item.kind}`} className="text-sm">
              <div className={`tabular ${item.kind === "buy" ? "text-emerald" : "text-sell"}`}>
                {item.kind} {item.volumeUsd && item.volumeUsd > 0 ? formatUsdVolume(item.volumeUsd) : `${formatOkb(item.okb)} OKB`}
              </div>
              <AddressLink address={item.trader} />
            </div>
          ))
        )}
      </aside>
    </div>
  );
}

function EarnView({
  account,
  walletClient,
  provider,
  chainKey,
  creatorClaim,
  tokens,
  deployed,
  setStatus,
  onDone,
}: {
  account: `0x${string}` | null;
  walletClient: WalletClient | null;
  provider: EthereumProvider | null;
  chainKey: ChainKey;
  creatorClaim: bigint;
  tokens: TokenRow[];
  deployed: boolean;
  setStatus: (v: string) => void;
  onDone: () => void;
}) {
  const mine = tokens.filter((t) => account && (t.creator === account || t.feeRecipient === account));
  // Internal pre-launch verification tokens are not listed publicly; claiming and collecting still cover them.
  const listedMine = visibleExploreTokens(mine);
  const session = useWalletSession();
  const [earnNote, setEarnNote] = useState<ActionNote>(null);
  const [earnBusy, setEarnBusy] = useState<"" | "claim" | "collect">("");
  const earnLock = useRef(false);

  function report(message: string, tone: "info" | "success" | "error" = "info") {
    setEarnNote({ tone, message });
  }

  async function collect() {
    if (!deployed) return report("Fee actions are paused until the network is ready. Try again in a moment.", "error");
    if (!walletClient || !account || !provider) { session.openLogin(); return report("Connect a wallet to collect fees.", "error"); }
    if (!LP_LOCKER_ADDRESS) return report("Fee actions are paused until the network is ready. Try again in a moment.", "error");
    if (earnLock.current) return;
    earnLock.current = true;
    setEarnBusy("collect");
    report("Checking your pools for fees to collect…");
    try {
      await assertSelectedChain(provider, chainKey);
      // The public snapshot leaves out internal verification tokens, but collecting still
      // covers them, so the collect targets come from the launchpad's full token list.
      // Merge rather than replace: an incomplete chain read (empty or partial list without an
      // error) must not drop tokens the page already loaded for this wallet.
      let pool: TokenRow[] = tokens;
      try {
        const fullState = await readLaunchpadState(chainKey);
        pool = mergeCollectTokens(tokens, fullState.tokens);
      } catch {
        /* fall back to the tokens already loaded */
      }
      // Only this wallet's own tokens (creator or fee recipient). Never fall back to every token on
      // the launchpad: a wallet with no tokens must not be asked to sign collects for other creators.
      const targets = pool.filter((t) => account && ownsFeeToken(t, account));
      if (targets.length === 0) throw new Error("This wallet has no tokens to collect fees for. Launch a token or be set as a fee recipient first.");
      const client = getPublicClient(chainKey);
      let collected = 0;
      let syncedEarlyMessage: string | null = null;
      let lastRevert = "No pool fees to collect yet.";
      for (const token of targets) {
        const div = await resolveDividendPool(chainKey, token).catch(() => ({ enabled: false, pool: null, deployed: false }));
        if (div.enabled && div.deployed && div.pool) {
          try {
            const res = await syncDividendPoolRewards({ chainKey, walletClient, account, pool: div.pool });
            if (res.txHash) collected += 1;
            if (res.tooEarly) syncedEarlyMessage = res.message;
          } catch (err) {
            lastRevert = err instanceof Error ? err.message : lastRevert;
          }
          continue;
        }
        try {
          await preflightContract(client, {
            account,
            address: LP_LOCKER_ADDRESS as Address,
            abi: lpLockerAbi,
            functionName: "collectFeesForToken",
            args: [token.address],
          });
        } catch (err) {
          lastRevert = err instanceof Error ? err.message : lastRevert;
          continue;
        }
        const gas = await bufferedContractGas(client, { account, address: LP_LOCKER_ADDRESS as Address, abi: lpLockerAbi, functionName: "collectFeesForToken", args: [token.address] });
        const hash = await walletClient.writeContract({
          account,
          chain: viemChainFor(chainKey),
          address: LP_LOCKER_ADDRESS as Address,
          abi: lpLockerAbi,
          functionName: "collectFeesForToken",
          args: [token.address],
          gas,
        });
        await waitForSuccessfulReceipt(client, hash, "Transaction");
        collected += 1;
      }
      if (collected === 0) {
        if (syncedEarlyMessage) {
          report(syncedEarlyMessage, "success");
          onDone();
          return;
        }
        throw new Error(lastRevert);
      }
      let parkedCount = 0;
      for (const token of targets) {
        try {
          const parked = (await client.readContract({
            address: LP_LOCKER_ADDRESS as Address,
            abi: lpLockerAbi,
            functionName: "pendingTokenFees",
            args: [token.address],
          })) as bigint;
          if (parked > 0n) parkedCount += 1;
        } catch {}
      }
      report(
        parkedCount > 0
          ? "Pool fees collected. Token-side fees on " + parkedCount + " pool(s) are parked until the 60s pool TWAP window is available (or chunked under TWAP protection)."
          : syncedEarlyMessage ?? "Pool fees collected.", "success");
      onDone();
    } catch (err) {
      report(plainActionError(err, "Collecting fees failed. Try again."), "error");
    } finally {
      earnLock.current = false;
      setEarnBusy("");
    }
  }

  async function claim() {
    if (!deployed) return report("Fee actions are paused until the network is ready. Try again in a moment.", "error");
    if (!walletClient || !account || !provider) { session.openLogin(); return report("Connect a wallet to claim your fees.", "error"); }
    if (earnLock.current) return;
    earnLock.current = true;
    setEarnBusy("claim");
    report("Checking your claimable fees…");
    try {
      await assertSelectedChain(provider, chainKey);
      const client = getPublicClient(chainKey);
      const [claimable, quoteFeeResult] = await Promise.all([
        readCreatorFees(chainKey, account),
        readCreatorQuoteFees(chainKey, account),
      ]);
      const quoteClaims = quoteFeeResult.rows.map((r) => r.address);
      const quoteReadFailed = quoteFeeResult.failed;
      if (claimable === 0n && quoteClaims.length === 0) {
        if (quoteReadFailed) {
          report("Some quote-token fee balances could not be read. Try claiming again in a moment.", "error");
          return;
        }
        throw new Error("No creator fees to claim.");
      }
      if (claimable > 0n) {
        await preflightContract(client, {
          account,
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFees",
        });
        const gas = await bufferedContractGas(client, { account, address: FEE_ROUTER_ADDRESS as Address, abi: feeRouterAbi, functionName: "claimCreatorFees" });
        const hash = await walletClient.writeContract({
          account,
          chain: viemChainFor(chainKey),
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFees",
          gas,
        });
        await waitForSuccessfulReceipt(client, hash, "Claim");
      }
      for (const quote of quoteClaims) {
        await preflightContract(client, {
          account,
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFeesQuote",
          args: [quote],
        });
        const gas = await bufferedContractGas(client, { account, address: FEE_ROUTER_ADDRESS as Address, abi: feeRouterAbi, functionName: "claimCreatorFeesQuote", args: [quote] });
        const quoteHash = await walletClient.writeContract({
          account,
          chain: viemChainFor(chainKey),
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFeesQuote",
          args: [quote],
          gas,
        });
        await waitForSuccessfulReceipt(client, quoteHash, "Claim");
      }
      report(
        quoteReadFailed
          ? "Creator fee claim submitted, but some quote-token fee balances could not be read. Try claiming again in a moment."
          : "Creator fee claim submitted.", "success");
      onDone();
    } catch (err) {
      report(plainActionError(err, "Claiming fees failed. Try again."), "error");
    } finally {
      earnLock.current = false;
      setEarnBusy("");
    }
  }

  return (
    <div className="grid gap-4 pb-8">
      <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
        <span
          aria-hidden="true"
          className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/55 to-transparent"
        />
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight text-white">Creator earnings</h2>
            <p className="mt-1 max-w-xl text-sm text-mute">
              Creators earn 70% of trading fees from their tokens. Collect accrued pool fees, then claim your OKB balance in one click.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-black/25 px-3.5 py-2.5 sm:min-w-[200px] sm:text-right">
            <div className="text-[11px] uppercase tracking-[0.12em] text-mute">Claimable creator fees</div>
            <div className="tabular mt-1 text-2xl font-semibold text-[#00E38A]">{formatOkb(creatorClaim)} OKB</div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="earn-claim"
            disabled={earnBusy !== ""}
            aria-busy={earnBusy === "claim"}
            className="rounded-xl bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void claim()}
          >
            {earnBusy === "claim" ? "Claiming…" : "Claim creator fees"}
          </button>
          <button
            type="button"
            data-testid="earn-collect"
            disabled={earnBusy !== ""}
            aria-busy={earnBusy === "collect"}
            className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void collect()}
          >
            {earnBusy === "collect" ? "Collecting…" : "Collect pool fees"}
          </button>
        </div>
        <ActionFeedback note={earnNote} testId="earn-feedback" />

        <div className="mt-4 grid gap-2.5 border-t border-white/[0.07] pt-4 sm:grid-cols-2">
          <div className="rounded-xl border border-white/[0.07] bg-[#101620]/85 p-3">
            <div className="text-xs font-semibold text-white">1. Creator fee claims</div>
            <p className="mt-1 text-xs leading-relaxed text-mute">
              Every trade on your token generates pool fees. Tap Collect pool fees to gather them, then Claim creator fees to send OKB to your wallet.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#101620]/85 p-3">
            <div className="text-xs font-semibold text-white">2. Holder dividends</div>
            <p className="mt-1 text-xs leading-relaxed text-mute">
              Tokens launched with Holder Dividends pay creator fees to holders automatically, just for holding. Rewards are paid in rounds based on how much and how long you hold; selling everything before a round closes forfeits that round. No staking needed.
            </p>
          </div>
        </div>
      </section>

      <section className="panel rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-white">Your fee-earning tokens</h3>
          {account ? (
            <span className="tabular rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-xs text-mute">
              {listedMine.length} {listedMine.length === 1 ? "token" : "tokens"}
            </span>
          ) : null}
        </div>

        <div className="mt-3">
          {!account ? (
            <div className="rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
              <div className="font-display text-sm font-semibold text-white">Connect your wallet</div>
              <p className="mt-1 text-xs text-mute">
                Connect a wallet to see tokens you launched or receive creator fees for.
              </p>
            </div>
          ) : listedMine.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
              <div className="font-display text-sm font-semibold text-white">No creator tokens yet</div>
              <p className="mt-1 text-xs text-mute">
                Launch a token or be set as a fee recipient to start earning OKB from trading volume.
              </p>
            </div>
          ) : (
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {listedMine.map((t) => {
                const meta = parseMetadata(t.metadataURI);
                return (
                  <li
                    key={t.address}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#101620]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <TokenAvatar symbol={t.symbol} address={t.address} image={meta.image} size={38} />
                      <div className="min-w-0">
                        <Link href={`/token/${t.address}`} className="block truncate font-display text-sm font-semibold text-white hover:text-[#00E38A]">
                          {t.name} <span className="font-normal text-mute">{t.symbol}</span>
                        </Link>
                        <div className="tabular text-xs text-mute">
                          MC {t.marketCapUsd > 0 ? formatUsdCompact(t.marketCapUsd) : `${formatOkb(t.marketCap)} OKB`}
                        </div>
                        <div className="mt-0.5 text-[11px] text-mute">
                          Creator <AddressLink address={t.creator} />
                        </div>
                      </div>
                    </div>
                    <Link
                      href={`/token/${t.address}`}
                      className="shrink-0 rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                    >
                      Trade
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function BurnView({
  feeRouter,
  burns,
  publicPendingBuyback,
  explorer,
  deployed,
}: {
  feeRouter: FeeRouterState | null;
  burns: BurnTapeItem[];
  publicPendingBuyback: bigint;
  walletClient?: WalletClient | null;
  provider?: EthereumProvider | null;
  chainKey?: ChainKey;
  account?: `0x${string}` | null;
  explorer: string;
  deployed: boolean;
  setStatus?: (v: string) => void;
  onDone?: () => void;
}) {
  const mainTokenLabel =
    feeRouter?.mainToken && feeRouter.mainToken !== "0x0000000000000000000000000000000000000000" ? shortAddr(feeRouter.mainToken) : "Unset";

  return (
    <div className="grid gap-4 pb-8">
      <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
        <span
          aria-hidden="true"
          className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/55 to-transparent"
        />
        <h2 className="font-display text-xl font-semibold tracking-tight text-white">Buyback and burn</h2>
        <p className="mt-1 max-w-2xl text-sm text-mute">
          20% of protocol fees build up here to automatically buy back and burn the platform token once it launches.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="Pending buyback" value={`${formatOkb(publicPendingBuyback)} OKB`} />
          <Stat label="OKB spent" value={`${formatOkb(feeRouter?.totalOkbSpentOnBuybacks ?? 0n)} OKB`} />
          <Stat label="Tokens burned" value={formatTokens(feeRouter?.totalMainTokenBurned ?? 0n)} />
          <Stat label="Platform token" value={mainTokenLabel} />
          <Stat label="Buyback status" value={feeRouter?.mainTokenLocked ? "Automatic" : "Waiting for launch"} />
        </div>

        {mainTokenLabel === "Unset" ? (
          <p className="mt-3 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-xs text-mute">
            Main Platform Token: Unset (no official token deployed). Buybacks run automatically once the official platform token is locked on-chain.
          </p>
        ) : (
          <p className="mt-3 text-xs text-mute">
            Automatic buyback and burn is active for the locked platform token.
          </p>
        )}

        {!deployed ? (
          <p className="mt-2.5 text-xs text-mute">Buyback counters will populate once the network is active.</p>
        ) : null}
      </section>

      <section className="panel rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-white">Burn history</h3>
          <span className="tabular rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-xs text-mute">
            {burns.length} {burns.length === 1 ? "burn" : "burns"}
          </span>
        </div>

        {burns.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
            <div className="font-display text-sm font-semibold text-white">No burns yet</div>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-mute">
              Once the platform token launches, buybacks run automatically and every burn transaction will appear here.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-white/[0.06]">
            {burns.map((b) => (
              <li key={b.txHash} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center gap-2.5">
                  <span className="rounded-md border border-[#00E38A]/35 bg-[#00E38A]/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#00E38A]">
                    Burn
                  </span>
                  <span className="tabular text-sm text-ink">
                    {formatOkb(b.okbSpent)} OKB bought and burned{" "}
                    <span className="font-semibold text-white">{formatTokens(b.tokensBurned)}</span> tokens
                  </span>
                </div>
                <a
                  className="tabular text-xs text-cobalt hover:underline"
                  href={`${explorer}/tx/${b.txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {shortAddr(b.txHash)} ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
