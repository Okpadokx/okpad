"use client";

import { T } from "@/components/T";
import { isHiddenExploreToken } from "@/lib/config";
import { filterModeratedTokens } from "@/lib/moderation";

import { bufferedContractGas, launchContractGas } from "@/lib/gasBuffer";
import { PENDING_DROP_MS, quoteFor, readPendingLaunch, toLaunchInput, writePendingLaunch, type PendingLaunch } from "@/lib/launchForm";
import { readLaunchedToken } from "@/lib/launchReceipt";
import { waitForSuccessfulReceipt } from "@/lib/receipts";
import { guarded, type LaunchIntent } from "@/lib/txGuard";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "@/components/LocaleLink";
import { formatEther, parseUnits, type Address, type WalletClient } from "viem";
import { AddressLink } from "@/components/AddressLink";
import { BrandMark, ShieldIcon } from "@/components/BrandMark";
import { TabIcon, type AppTab } from "@/components/TabIcon";
import { SiteFooter } from "@/components/SiteFooter";
import { TokenAvatar } from "@/components/TokenAvatar";
import { HomeView } from "@/components/home/HomeView";
import { BurnView } from "@/components/burn/BurnView";
import { EarnView } from "@/components/earn/EarnView";
import { LaunchWizard } from "@/components/launch/LaunchWizard";
import { useConnectFirst } from "@/components/launch/useConnectFirst";
import { useLaunchForm } from "@/components/launch/useLaunchForm";
import { usePairCoins } from "@/components/launch/usePairCoins";
import { CommandJump } from "@/components/CommandJump";
import {
  CLEAR_TOKEN_SEARCH_EVENT,
  FOCUS_TOKEN_SEARCH_EVENT,
  TOKEN_SEARCH_SELECTOR,
} from "@/components/SearchShortcut";
import { tabFromSearch, tabHref, tabTitle } from "@/lib/appTab";
import { ProfileButton } from "@/components/ProfileButton";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Tx } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { localeFromPathname, localizeHref, stripLocalePrefix } from "@/lib/i18n/locale";
import { WalletControls } from "@/components/WalletControls";
import { WrongNetworkNotice } from "@/components/WrongNetworkNotice";
import { ActionFeedback } from "@/components/ActionFeedback";
import { useSiteControl } from "@/components/useSiteControl";
import { useWalletSession } from "@/components/WalletSession";
import { pauseReason } from "@/lib/siteControl";
import { preflightContract } from "@/lib/preflight";
import {
  READ_TIMEOUT_MS,
  countLaunchErrors,
  plainActionError,
  validateLaunchForm,
  isReplacedError,
  isRevertError,
  waitForWallet,
  withTimeout,
} from "@/lib/formErrors";
import { DEFAULT_FEED, type FeedOptions } from "@/lib/homeFeed";
import {
  APP_NAME,
  FEE_ROUTER_ADDRESS,
  LAUNCH_FEE_OKB,
  LAUNCHPAD_ADDRESS,
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  holderDividendFactoryReady,
  OK_ADDRESS_ENABLED,
  defaultPublicTradeToken,
  publicPendingBuybackOkb,
  aggregateExploreTokens,
  contractsReady,
  visibleExploreTape,
  visibleExploreTokens,
} from "@/lib/config";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
import { formatGas, formatOkb, formatQuote, formatTokens, formatUsdCompact, formatUsdPrice, parseOkb, parseTradeAmount,
  parseQuoteUnits, shortAddr } from "@/lib/format";
import { quoteByAddress, quoteKind } from "@/lib/quotes";
import { launchMinTokens } from "@/lib/launchMath";
import { pairCoinUnavailable, readUsablePairCoins } from "@/lib/pairCoinStatus";
import { attachUsdPrices, fallbackUsdPrices, readQuoteUsdPrices } from "@/lib/prices";
import { encodeMetadata, parseMetadata, sanitizeLaunchText } from "@/lib/metadata";
import { resolveOkLaunchSalt } from "@/lib/okAddressLaunch";
import { mineOkAddressInWorker } from "@/lib/okAddressClient";
import { predictTokenOffchain, readerFromClient } from "@/lib/okAddress";
import { randomLaunchSalt } from "@/lib/okAddressMine";
import { fetchLaunchSnapshot, fetchTokenSnapshot } from "@/lib/snapshotClient";
import { feeFromJson, quoteUsdPricesFromJson, tokenFromJson, type LaunchSnapshot } from "@/lib/snapshotCodec";
import { erc20Abi, launchpadAbi } from "@/lib/abi";
import {
  getPublicClient,
  quoteSwap,
  readBurnTape,
  readCreatorFees,
  readHolders,
  readLaunchpadState,
  readTelemetry,
  readTradeTape,
  type CreatorOkbFees,
  type BurnTapeItem,
  type FeeRouterState,
  type Telemetry,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { assertAddress, assertSelectedChain, ensureSelectedChain, hasInjectedWallet, readChainId, walletErrorMessage, type EthereumProvider } from "@/lib/wallet";

/** Each tab brings its own code, so opening Explore does not download the trade panel. */
const TradeTab = dynamic(() => import("@/components/token/TradeTab").then((m) => m.TradeTab), {
  loading: () => (
    <p className="min-h-[430px] pt-6 text-sm text-mute" role="status">
      <T k="LaunchApp.loading" />
    </p>
  ),
});

const NO_CREATOR_FEES: CreatorOkbFees = { total: 0n, rows: [], failed: false };

type Tab = AppTab;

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
    launchFee: snapshot.chainId !== null ? BigInt(snapshot.launchFee) : null,
    quoteUsdPrices: mergeUsdPrices(quoteUsdPricesFromJson(snapshot.quoteUsdPrices), pricesFromTokens(tokens)),
  };
}

export default function LaunchApp({
  initialSnapshot = null,
  initialTab = "explore",
}: {
  initialSnapshot?: LaunchSnapshot | null;
  initialTab?: Tab;
}) {
  const session = useWalletSession();
  const { tx } = useLocale();
  const chainKey = session.chainKey;
  const account = session.account;
  const provider = session.provider;
  const walletClient = session.walletClient;
  const boot = bootLaunchSnapshot(initialSnapshot);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [telemetry, setTelemetry] = useState<Telemetry>({
    chainId: boot?.chainId ?? null,
    blockNumber: boot?.blockNumber ?? null,
    gasPrice: null,
    rpcOk: boot?.chainId != null,
  });
  const [tokens, setTokens] = useState<TokenRow[]>(boot?.tokens ?? []);
  /** What the list leaves out: how many tokens exist in all, and whether some contracts could not be read. */
  const [listed, setListed] = useState<{ tokenCount: number | null; incomplete: boolean }>({
    tokenCount: initialSnapshot?.tokenCount ?? null,
    incomplete: Boolean(initialSnapshot?.incompleteSuites?.length),
  });
  const [feeRouter, setFeeRouter] = useState<FeeRouterState | null>(boot?.feeRouter ?? null);
  const [deployed, setDeployed] = useState(boot?.deployed ?? false);
  const [ready, setReady] = useState(Boolean(boot));
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [burns, setBurns] = useState<BurnTapeItem[]>([]);
  const [query, setQuery] = useState("");
  const [feedOptions, setFeedOptions] = useState<FeedOptions>(DEFAULT_FEED);
  // Null until the factory's launch fee was read, so the page never shows an assumed one.
  const [launchFee, setLaunchFee] = useState<bigint | null>(boot?.launchFee ?? null);
  const [selected, setSelected] = useState<Address | null>(boot?.tokens[0]?.address ?? null);
  /** Last known row of the selected token, for when the list leaves it out. */
  const [picked, setPicked] = useState<TokenRow | null>(null);
  const [status, setStatus] = useState("");
  const [creatorClaim, setCreatorClaim] = useState<CreatorOkbFees>(NO_CREATOR_FEES);
  const [quoteUsdPrices, setQuoteUsdPrices] = useState<Record<string, number>>(boot?.quoteUsdPrices ?? {});
  const searchFocusPending = useRef(false);

  const chain = CHAINS[chainKey];

  const refreshLock = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    try {
      let state: { tokens: TokenRow[]; feeRouter: FeeRouterState | null; deployed: boolean; launchFee: bigint };
      let tel: Telemetry;
      let nextQuoteUsdPrices: Record<string, number> = {};
      try {
        const snapshot = await fetchLaunchSnapshot(chainKey);
        state = snapshot;
        setListed({ tokenCount: snapshot.tokenCount, incomplete: snapshot.incomplete });
        nextQuoteUsdPrices = mergeUsdPrices(snapshot.quoteUsdPrices, pricesFromTokens(snapshot.tokens));
        tel = {
          chainId: snapshot.chainId,
          blockNumber: snapshot.blockNumber,
          gasPrice: null,
          rpcOk: snapshot.chainId !== null,
        };
      } catch {
        const [fallbackTel, fallbackState, modRes] = await Promise.all([
          readTelemetry(chainKey),
          readLaunchpadState(chainKey),
          fetch("/api/moderation", { cache: "no-store", signal: AbortSignal.timeout(3_000) })
            .then((r) => (r.ok ? (r.json() as Promise<{ hidden?: string[] }>) : { hidden: [] }))
            .catch(() => ({ hidden: [] as string[] })),
        ]);
        tel = fallbackTel;
        const visibleFallback = filterModeratedTokens(
          fallbackState.tokens.filter((t) => !isHiddenExploreToken(t.address)),
          modRes.hidden ?? [],
        );
        const priced = await attachUsdPrices(chainKey, visibleFallback);
        state = { ...fallbackState, tokens: priced };
        setListed({ tokenCount: null, incomplete: Boolean(fallbackState.incompleteSuites?.length) });
        nextQuoteUsdPrices = pricesFromTokens(priced);
      }
      setTelemetry(tel);
      setTokens(state.tokens);
      setFeeRouter(state.feeRouter);
      setDeployed(state.deployed);
      setQuoteUsdPrices((prev) => mergeUsdPrices(prev, nextQuoteUsdPrices));
      setReady(true);
      if (tel.rpcOk) setLaunchFee(state.launchFee);
      if (!selected && state.tokens[0]) setSelected(state.tokens[0].address);

      void Promise.all([
        readBurnTape(chainKey).catch(() => []),
        readTradeTape(chainKey, state.tokens).catch(() => []),
        tel.gasPrice === null ? readTelemetry(chainKey).catch(() => tel) : Promise.resolve(tel),
      ]).then(([burnLogs, trades, nextTel]) => {
        setBurns(burnLogs);
        setTape(trades);
        setTelemetry(nextTel);
      });
    } catch {
      // X Layer didn't answer. What is on screen stays, and the page says it is offline.
      setTelemetry((last) => ({ ...last, rpcOk: false }));
      setDeployed((was) => was || contractsReady(chainKey));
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

  /** Opens a tab and puts it in the address, so reload, share and the back button work as on any other page. */
  const openTab = useCallback((next: Tab) => {
    setTab(next);
    if (tabFromSearch(window.location.search) === next) return;
    window.history.pushState(null, "", localizeHref(tabHref(next), localeFromPathname(window.location.pathname)));
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const follow = () => {
      if (stripLocalePrefix(window.location.pathname) === "/") setTab(tabFromSearch(window.location.search));
    };
    follow();
    if (new URLSearchParams(window.location.search).get("focusSearch") === "1") {
      setTab("explore");
      searchFocusPending.current = true;
    }
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);

  useEffect(() => {
    document.title = tx(tabTitle(tab));
  }, [tab]);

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
      openTab("explore");
    };
    const onClear = () => setQuery("");
    window.addEventListener(FOCUS_TOKEN_SEARCH_EVENT, onFocus);
    window.addEventListener(CLEAR_TOKEN_SEARCH_EVENT, onClear);
    return () => {
      window.removeEventListener(FOCUS_TOKEN_SEARCH_EVENT, onFocus);
      window.removeEventListener(CLEAR_TOKEN_SEARCH_EVENT, onClear);
    };
  }, [openTab]);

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
      setCreatorClaim(NO_CREATOR_FEES);
      return;
    }
    readCreatorFees(chainKey, account).then(setCreatorClaim).catch(() => setCreatorClaim({ ...NO_CREATOR_FEES, failed: true }));
  }, [account, chainKey, feeRouter]);

  // With very many launches the list holds only some tokens. The selected one is then read on its own.
  useEffect(() => {
    if (!selected) return;
    const listedRow = tokens.find((token) => token.address.toLowerCase() === selected.toLowerCase());
    // Missing from a complete list means it was taken off the site's lists.
    if (listedRow || listed.tokenCount === null) {
      setPicked(listedRow ?? null);
      return;
    }
    let cancelled = false;
    fetchTokenSnapshot(chainKey, selected)
      .then((answer) => {
        if (!cancelled && answer.token) setPicked(answer.token);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tokens, selected, chainKey, listed.tokenCount]);

  // Internal pre-launch verification tokens stay out of the Explore feed (see HIDDEN_EXPLORE_TOKENS).
  const exploreTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const exploreTape = useMemo(() => visibleExploreTape(tape, tokens), [tape, tokens]);
  // The same verification tokens stay out of the Trade picker, its default selection and its recent trades.
  const tradeTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const tradeToken = useMemo(() => defaultPublicTradeToken(tokens, selected, picked), [tokens, selected, picked]);
  const active = tradeToken;
  const rawStatus = status || session.status;
  // "Connected 0x…" is redundant with the wallet button, so it never gets a banner.
  const bannerStatus = /^Connected\b/i.test(rawStatus.trim()) || rawStatus === "This wallet is not on X Layer." ? "" : rawStatus;

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a href="#main" className="skip-link">
        <T k="LaunchApp.skipToThePage" />
      </a>
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-x-4 sm:px-4">
          <a
            href="/"
            className="flex shrink-0 items-center gap-2 rounded font-display text-sm font-semibold tracking-tight"
            onClick={(event) => {
              // Opening the home page in a new tab still works the normal way.
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              openTab("explore");
              window.scrollTo({ top: 0 });
            }}
          >
            <BrandMark size={28} />
            {APP_NAME}
          </a>
          <nav className="hidden min-w-0 items-center gap-0.5 md:order-last md:flex md:w-full xl:order-none xl:w-auto" aria-label="App sections">
            {TABS.map((item) => (
              <button
                key={item.id}
                onClick={() => openTab(item.id)}
                aria-current={tab === item.id ? "page" : undefined}
                className={`px-2.5 py-1.5 text-sm transition-colors md:px-3 ${tab === item.id ? "font-display font-bold text-ink underline decoration-chrome decoration-2 underline-offset-[10px]" : "font-semibold text-[#C9CED6] hover:text-ink"}`}
              >
                <Tx text={item.label} />
              </button>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <Link href="/analytics" className="hidden rounded-lg px-2 py-1.5 text-xs font-semibold text-[#C9CED6] transition-colors hover:text-ink lg:inline-flex lg:text-sm">
              <T k="LaunchApp.analytics" />
            </Link>
            <Link href="/leaderboard" className="hidden rounded-lg px-2 py-1.5 text-xs font-semibold text-[#C9CED6] transition-colors hover:text-ink lg:inline-flex lg:text-sm">
              <T k="LaunchApp.leaderboard" />
            </Link>
            <Link
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs (opens in a new tab)"
              className="hidden rounded-lg px-2 py-1.5 text-xs font-semibold text-[#C9CED6] transition-colors hover:text-ink lg:inline-flex lg:text-sm"
            >
              <T k="LaunchApp.docs" />
            </Link>
            <LanguageSwitch className="mr-1 hidden sm:flex" />
            <ProfileButton />
            <WalletControls />
          </div>
        </div>
        <CommandJump trigger={false} />
        {session.account && session.walletChainId !== null && session.walletChainId !== 196 ? (
          <WrongNetworkNotice onSwitch={() => void session.switchMainnet()} />
        ) : null}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-2 pb-1.5 text-xs font-semibold text-[#C9CED6] sm:px-3 lg:hidden" aria-label="Quick links">
          <LanguageSwitch className="px-2 py-1.5 sm:hidden" />
          <button
            type="button"
            className={`rounded px-2 py-1.5 md:hidden ${tab === "burn" ? "text-ink" : "hover:text-ink"}`}
            onClick={() => openTab("burn")}
            aria-current={tab === "burn" ? "page" : undefined}
          >
            <T k="LaunchApp.burn" />
          </button>
          <Link href="/analytics" className="rounded px-2 py-1.5 hover:text-ink">
            <T k="LaunchApp.analytics" />
          </Link>
          <Link href="/leaderboard" className="rounded px-2 py-1.5 hover:text-ink">
            <T k="LaunchApp.leaderboard" />
          </Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer" className="rounded px-2 py-1.5 hover:text-ink">
            <T k="docs_page.docs" /> <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>
          </Link>
        </div>
      </header>

      <main id="main" className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-3 pb-24 pt-3 sm:px-4 md:pb-6">
        {tab === "explore" || tab === "earn" || tab === "burn" || tab === "trade" ? null : !ready ? (
          <p className="mb-2 text-xs text-mute"><T k="LaunchApp.readingLiveMarkets" /></p>
        ) : !deployed ? (
          <p className="mb-2 text-xs text-mute"><T k="LaunchApp.awaitingDeploymentCountersStayAt" /></p>
        ) : null}
        {bannerStatus ? (
          <p className="mb-3 rounded border border-line bg-card px-3 py-2 text-sm text-ink" role="status">
            {bannerStatus}
          </p>
        ) : null}

        {tab === "explore" && (
          <HomeView
            chainKey={chainKey}
            explorer={chain.explorer}
            tokens={exploreTokens}
            tokenCount={listed.tokenCount}
            incomplete={listed.incomplete}
            tape={exploreTape}
            ready={ready}
            online={telemetry.rpcOk}
            launchFee={launchFee}
            query={query}
            setQuery={setQuery}
            options={feedOptions}
            setOptions={setFeedOptions}
            onRetry={() => void refresh()}
            onLaunch={() => openTab("launch")}
            onTrade={(addr, row) => {
              setSelected(addr);
              if (row) setPicked(row);
              openTab("trade");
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
          <TradeTab
            token={active}
            tokens={tradeTokens}
            tokenCount={listed.tokenCount}
            chainKey={chainKey}
            ready={ready}
            online={telemetry.rpcOk}
            onSelect={(address, row) => {
              setSelected(address);
              if (row) setPicked(row);
            }}
            onDone={() => void refresh()}
            onRetry={() => void refresh()}
            onLaunch={() => openTab("launch")}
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
            usdPrices={quoteUsdPrices}
            ready={ready}
            deployed={ready ? deployed : true}
            onDone={refresh}
            onLaunch={() => openTab("launch")}
          />
        )}
        {tab === "burn" && (
          <BurnView
            feeRouter={feeRouter}
            burns={burns}
            publicPendingBuyback={publicPendingBuybackOkb(feeRouter?.pendingBuybackOKB, tokens)}
            okbUsd={quoteUsdPrices.OKB ?? 0}
            chainKey={chainKey}
            ready={ready}
          />
        )}
      </main>
      <SiteFooter padded />

      <nav className="fixed inset-x-0 bottom-0 z-30 glass-bar border-t md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="App sections">
        <div className="grid grid-cols-5">
          {MOBILE_TABS.map((item) => (
            <button
              key={item.id}
              onClick={() => openTab(item.id)}
              aria-current={tab === item.id ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-semibold ${tab === item.id ? "text-ink" : "text-[#C9CED6]"}`}
            >
              <TabIcon id={item.id} active={tab === item.id} />
              <Tx text={item.label} />
            </button>
          ))}
          <Link
            href="/profile"
            className="flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-semibold text-[#C9CED6]"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="9" cy="6.2" r="2.6" fill="none" stroke="#C9CED6" strokeWidth="1.4" />
              <path d="M3.8 14.4c.7-2.6 2.6-3.9 5.2-3.9s4.5 1.3 5.2 3.9" fill="none" stroke="#C9CED6" strokeWidth="1.4" />
            </svg>
            <T k="LaunchApp.profile" />
          </Link>
        </div>
      </nav>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="text-[11px] uppercase tracking-[0.06em] text-mute">{label}</div>
      <div className="tabular mt-0.5 text-sm font-semibold text-white">{value}</div>
      {hint ? <div className="tabular mt-0.5 text-[11px] text-mute">{hint}</div> : null}
    </div>
  );
}

/** Shared by every copy of the launch form, so leaving the tab while the wallet is open can't start a second launch. */
const launchLock = { current: false };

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
  const siteControl = useSiteControl();
  const launch = useLaunchForm();
  const { form, setNote } = launch;
  const { name, symbol, description, image, twitter, telegram, website, devBuy, preset, taxBps } = form;
  const holderDividends = form.feeTarget === "holders";
  const feeRecipient = form.feeTarget === "other" ? form.feeRecipient : "";
  const quoteAsset = quoteFor(form);
  /** Salt sent with the launch. The 0C0C miner fills it by default; a user-picked salt wins. */
  const [launchSalt, setLaunchSalt] = useState<`0x${string}` | "">("");
  const [userPickedSalt, setUserPickedSalt] = useState(false);
  const [okAddressMining, setOkAddressMining] = useState(false);
  const [okAddressFallback, setOkAddressFallback] = useState(false);
  const [usdPrices, setUsdPrices] = useState<Record<string, number>>(() => mergeUsdPrices(fallbackUsdPrices(), snapshotUsdPrices));
  const session = useWalletSession();
  const connectFirst = useConnectFirst({ connected: Boolean(walletClient && account && provider), openLogin: session.openLogin, setNote });
  const pairCoins = usePairCoins(chainKey);
  const [launching, setLaunching] = useState(false);
  /** A launch that was broadcast but not confirmed yet. While set, Launch only re-checks it and never sends another. */
  const [pendingLaunch, setPendingLaunchState] = useState<PendingLaunch | null>(null);

  function setPendingLaunch(pending: PendingLaunch | null) {
    writePendingLaunch(pending);
    setPendingLaunchState(pending);
  }

  // Leaving the page mid-launch must not lose track of it, or the restored form could launch twice.
  useEffect(() => {
    setPendingLaunchState(readPendingLaunch(account));
  }, [account]);

  // Fill launchSalt with a 0C0C salt on the review step, unless the user already picked one.
  useEffect(() => {
    if (!OK_ADDRESS_ENABLED || launch.step !== "review" || userPickedSalt || !account) {
      setOkAddressMining(false);
      return;
    }
    if (launchSalt) {
      setOkAddressMining(false);
      return;
    }
    let cancelled = false;
    let cleanName = "";
    let cleanSymbol = "";
    try {
      cleanName = sanitizeLaunchText(name, 32);
      cleanSymbol = sanitizeLaunchText(symbol, 12);
    } catch {
      return;
    }
    setOkAddressMining(true);
    setOkAddressFallback(false);
    (async () => {
      try {
        const client = getPublicClient(chainKey);
        const reader = readerFromClient(client, LAUNCHPAD_ADDRESS as Address);
        const probe = await predictTokenOffchain(reader, account, cleanName, cleanSymbol, randomLaunchSalt());
        if (cancelled) return;
        const mined = await mineOkAddressInWorker({
          creator: account,
          name: cleanName,
          symbol: cleanSymbol,
          inputs: probe.inputs,
          quote: quoteAsset.address,
        });
        if (cancelled) return;
        if (mined.found && mined.salt) {
          setLaunchSalt(mined.salt);
        } else {
          setOkAddressFallback(true);
        }
      } catch {
        if (!cancelled) setOkAddressFallback(true);
      } finally {
        if (!cancelled) setOkAddressMining(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, chainKey, launch.step, launchSalt, name, quoteAsset.address, symbol, userPickedSalt]);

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

  async function submit() {
    if (launchLock.current) {
      if (!launching) setNote({ tone: "info", message: "A launch is already open in your wallet. Confirm or reject it there first." });
      return;
    }
    const pending = pendingLaunch ?? readPendingLaunch(account);
    if (pending) {
      const short = pending.hash.slice(0, 10) + "…";
      launchLock.current = true;
      setLaunching(true);
      setNote({ tone: "info", message: "Checking whether your earlier launch was confirmed…" });
      const notFoundAsNull = (err: unknown) => {
        if (err instanceof Error && /not.*found|could not be found/i.test(err.message + " " + err.name)) return null;
        throw err;
      };
      try {
        const client = getPublicClient(chainKey);
        const receipt = await withTimeout(client.getTransactionReceipt({ hash: pending.hash }).catch(notFoundAsNull), READ_TIMEOUT_MS);
        if (receipt?.status === "success") {
          setPendingLaunch(null);
          launch.finish({ hash: pending.hash, ...(readLaunchedToken(receipt) ?? { address: null, name, symbol, image }) });
          onLaunched();
        } else if (receipt) {
          setPendingLaunch(null);
          setNote({ tone: "error", message: "Your earlier launch failed on X Layer, so no token was created. You can launch again." });
        } else if (
          Date.now() - pending.sentAt > PENDING_DROP_MS &&
          !(await withTimeout(client.getTransaction({ hash: pending.hash }).catch(notFoundAsNull), READ_TIMEOUT_MS))
        ) {
          setPendingLaunch(null);
          setNote({ tone: "error", message: "X Layer has no record of your earlier launch (" + short + "), so it was dropped. Check your wallet activity, then you can launch again." });
        } else {
          setNote({ tone: "error", message: "Your earlier launch (" + short + ") is still waiting to be confirmed. No new launch was sent. Check it in your wallet or on the X Layer explorer." });
        }
      } catch {
        setNote({ tone: "error", message: "Couldn't check your earlier launch (" + short + ") right now. No new launch was sent. Try checking again in a moment." });
      } finally {
        launchLock.current = false;
        setLaunching(false);
      }
      return;
    }

    if (launch.imageUploading) {
      setNote({ tone: "info", message: "Wait for the image to finish uploading, then launch." });
      return;
    }

    // 1. Check the form itself first, before any wallet step.
    const errors = validateLaunchForm(toLaunchInput(form));
    if (countLaunchErrors(errors) > 0) {
      launch.showErrors(errors);
      return;
    }

    const paused = pauseReason(siteControl, "launch", Number(devBuy) > 0);
    if (paused) {
      setNote({ tone: "error", message: paused });
      return;
    }

    // 2. Wallet and network checks, reported right under the button.
    if (!deployed) {
      setNote({ tone: "error", message: "Launching is paused until the network is ready. Try again in a moment." });
      return;
    }
    if (!walletClient || !account || !provider) {
      connectFirst();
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
      if (quoteAsset.kind === "coin" && !(await withTimeout(readUsablePairCoins(chainKey), READ_TIMEOUT_MS)).has(quoteAsset.id)) {
        throw new Error(pairCoinUnavailable(quoteAsset.symbol));
      }
      const cleanName = sanitizeLaunchText(name, 32);
      const cleanSymbol = sanitizeLaunchText(symbol, 12);
      let salt = (launchSalt ||
        ("0x" + Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")) as `0x${string}`) as `0x${string}`;
      if (OK_ADDRESS_ENABLED) {
        const resolved = await resolveOkLaunchSalt({
          client: getPublicClient(chainKey),
          creator: account,
          name: cleanName,
          symbol: cleanSymbol,
          quote: quoteAsset.address,
          currentSalt: launchSalt,
          userPicked: userPickedSalt,
        });
        salt = resolved.salt;
        setLaunchSalt(resolved.salt);
        if (resolved.fallback) {
          setOkAddressFallback(true);
          setNote({ tone: "info", message: resolved.message });
        } else if (resolved.userPicked && resolved.message) {
          setNote({ tone: "info", message: resolved.message });
        }
      }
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
      const intent: LaunchIntent = {
        kind: "launch",
        name: cleanName,
        symbol: cleanSymbol,
        quote: quoteAsset.address,
        buyAmount,
        feeRecipient: recipient as Address,
        extraTaxBps: taxBps,
        preset,
      };
      const asking = (message: string) => (detail: string) => setNote({ tone: "info", message, detail });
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
            const resetHash = await waitForWallet(guarded({ walletClient, account, onConfirm: asking("Reset the old " + quoteAsset.symbol + " approval in your wallet.") }, { kind: "approve", amount: 0n, for: intent }).writeContract({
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
          const approveHash = await waitForWallet(guarded({ walletClient, account, onConfirm: asking("Approve " + quoteAsset.symbol + " in your wallet so the launch can use your initial buy.") }, { kind: "approve", amount: buyAmount, for: intent }).writeContract({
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
        quoteAsset.kind === "coin" ? launchMinTokens(buyAmount, quoteAsset.presets[preset]?.amount ?? 0n) : buyAmount > 0n ? 1n : 0n,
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
      const gas = await withTimeout(launchContractGas(client, {
        account,
        address: LAUNCHPAD_ADDRESS as Address,
        abi: launchpadAbi,
        functionName: "launchQuoted",
        args: launchArgs,
        value,
      }), READ_TIMEOUT_MS);
      const hash = await waitForWallet(guarded({ walletClient, account, onConfirm: asking("Confirm the launch in your wallet.") }, intent).writeContract({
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
      setPendingLaunch({ hash, account, sentAt: Date.now() });
      setNote({ tone: "info", message: "Launch sent. Waiting for X Layer to confirm it…" });
      const receipt = await waitForWallet(waitForSuccessfulReceipt(getPublicClient(chainKey), hash, "Transaction"), () => setNote({ tone: "info", message: "Launch sent. X Layer is taking longer than usual to confirm it. Don't launch again." }));
      setPendingLaunch(null);
      // A launch that was sped up in the wallet was confirmed under another hash.
      launch.finish({ hash: receipt.transactionHash ?? hash, ...(readLaunchedToken(receipt) ?? { address: null, name, symbol, image }) });
      setStatus("");
      onLaunched();
    } catch (err) {
      if (launchSentHash && isReplacedError(err)) {
        setPendingLaunch(null);
        setNote({ tone: "error", message: "The launch was cancelled or replaced in your wallet, so no token was created. You can try again." });
      } else if (launchSentHash) {
        // The launch was broadcast. It may still confirm, so never say it failed or invite a retry.
        setNote({
          tone: "error",
          message: isRevertError(err)
            ? (setPendingLaunch(null), "The launch transaction failed on X Layer, so no token was created. You can try again.")
            : "Your launch was sent but X Layer hasn't confirmed it yet. It may still go through. Check transaction " + launchSentHash.slice(0, 10) + "… in your wallet or on the X Layer explorer before launching again, so you don't launch twice.",
        });
      } else if (approvalSent && !isRevertError(err) && !isReplacedError(err)) {
        setNote({ tone: "error", message: "Your " + quoteAsset.symbol + " approval was sent but hasn't been confirmed yet. Wait a moment, then launch again." });
      } else {
        setNote({ tone: "error", message: plainActionError(err, "The launch failed. Nothing was created. Try again.", quoteAsset.symbol) });
      }
    } finally {
      launchLock.current = false;
      setLaunching(false);
    }
  }

  return (
    <LaunchWizard
      launch={launch}
      chainKey={chainKey}
      account={account}
      okbBalance={session.balance}
      usdPrices={usdPrices}
      pairCoins={pairCoins}
      deployed={deployed}
      launching={launching}
      pendingHash={pendingLaunch?.hash ?? null}
      customSalt={launchSalt}
      userPickedSalt={userPickedSalt}
      okAddressMining={okAddressMining}
      okAddressFallback={okAddressFallback}
      onCustomSalt={(salt) => {
        setUserPickedSalt(salt !== "");
        setLaunchSalt(salt);
        setOkAddressFallback(false);
      }}
      onSubmit={() => void submit()}
      onConnect={session.openLogin}
    />
  );
}

