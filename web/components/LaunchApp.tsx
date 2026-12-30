"use client";
import { isHiddenExploreToken } from "@/lib/config";
import { filterModeratedTokens } from "@/lib/moderation";

import { bufferedContractGas, launchContractGas } from "@/lib/gasBuffer";
import { PENDING_DROP_MS, quoteFor, readPendingLaunch, toLaunchInput, writePendingLaunch, type PendingLaunch } from "@/lib/launchForm";
import { readLaunchedToken } from "@/lib/launchReceipt";
import { waitForSuccessfulReceipt } from "@/lib/receipts";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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
import { useLaunchForm } from "@/components/launch/useLaunchForm";
import { CommandJump } from "@/components/CommandJump";
import {
  CLEAR_TOKEN_SEARCH_EVENT,
  FOCUS_TOKEN_SEARCH_EVENT,
  TOKEN_SEARCH_SELECTOR,
} from "@/components/SearchShortcut";
import { ProfileButton } from "@/components/ProfileButton";
import { WalletControls } from "@/components/WalletControls";
import { TradeFeedbackBanner, type TradeFeedback } from "@/components/TradeFeedbackBanner";
import { ActionFeedback } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { preflightContract } from "@/lib/preflight";
import {
  READ_TIMEOUT_MS,
  countLaunchErrors,
  plainActionError,
  validateLaunchForm,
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
  defaultPublicTradeToken,
  publicPendingBuybackOkb,
  visibleExploreTape,
  visibleExploreTokens,
} from "@/lib/config";
import { CHAINS, DEFAULT_CHAIN, viemChainFor, type ChainKey } from "@/lib/chains";
import { formatGas, formatOkb, formatQuote, formatTokens, formatUsdCompact, formatUsdPrice, parseOkb, parseTradeAmount,
  parseQuoteUnits, shortAddr } from "@/lib/format";
import { quoteByAddress, quoteKind } from "@/lib/quotes";
import { attachUsdPrices, fallbackUsdPrices, readQuoteUsdPrices } from "@/lib/prices";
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
import { encodeMetadata, sanitizeLaunchText } from "@/lib/metadata";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";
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
    const next = new URLSearchParams(window.location.search).get("tab");
    if (next === "explore" || next === "launch" || next === "trade" || next === "earn" || next === "burn") {
      setTab(next);
    }
    if (new URLSearchParams(window.location.search).get("focusSearch") === "1") {
      setTab("explore");
      searchFocusPending.current = true;
    }
  }, []);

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
      setCreatorClaim(NO_CREATOR_FEES);
      return;
    }
    readCreatorFees(chainKey, account).then(setCreatorClaim).catch(() => setCreatorClaim({ ...NO_CREATOR_FEES, failed: true }));
  }, [account, chainKey, feeRouter]);

  // Internal pre-launch verification tokens stay out of the Explore feed (see HIDDEN_EXPLORE_TOKENS).
  const exploreTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const exploreTape = useMemo(() => visibleExploreTape(tape), [tape]);
  // The same verification tokens stay out of the Trade picker, its default selection and its recent trades.
  const tradeTokens = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const tradeToken = useMemo(() => defaultPublicTradeToken(tokens, selected), [tokens, selected]);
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
            <Link href="/analytics" className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink lg:inline-flex lg:text-sm">
              Analytics
            </Link>
            <Link href="/leaderboard" className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink lg:inline-flex lg:text-sm">
              Leaderboard
            </Link>
            <Link
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs (opens in a new tab)"
              className="hidden rounded-lg px-2 py-1.5 text-xs text-mute transition-colors hover:text-ink lg:inline-flex lg:text-sm"
            >
              Docs ↗
            </Link>
            <ProfileButton />
            <WalletControls />
          </div>
        </div>
        <CommandJump trigger={false} />
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-2 pb-1.5 text-xs text-mute sm:px-3 lg:hidden" aria-label="Quick links">
          <button
            type="button"
            className={`rounded px-2 py-1.5 md:hidden ${tab === "burn" ? "text-ink" : "hover:text-ink"}`}
            onClick={() => setTab("burn")}
          >
            Burn
          </button>
          <Link href="/analytics" className="rounded px-2 py-1.5 hover:text-ink">
            Analytics
          </Link>
          <Link href="/leaderboard" className="rounded px-2 py-1.5 hover:text-ink">
            Leaderboard
          </Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer" className="rounded px-2 py-1.5 hover:text-ink">
            Docs <span aria-hidden="true" className="ml-0.5 text-[10px] opacity-70">↗</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto min-w-0 max-w-6xl px-3 pb-24 pt-3 sm:px-4 md:pb-6">
        {tab === "explore" || tab === "earn" || tab === "burn" ? null : !ready ? (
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
          <HomeView
            chainKey={chainKey}
            explorer={chain.explorer}
            tokens={exploreTokens}
            tape={exploreTape}
            ready={ready}
            online={telemetry.rpcOk}
            launchFee={launchFee}
            query={query}
            setQuery={setQuery}
            options={feedOptions}
            setOptions={setFeedOptions}
            onRetry={() => void refresh()}
            onLaunch={() => {
              setTab("launch");
              window.scrollTo({ top: 0 });
            }}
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
            usdPrices={quoteUsdPrices}
            ready={ready}
            deployed={ready ? deployed : true}
            onDone={refresh}
            onLaunch={() => {
              setTab("launch");
              window.scrollTo({ top: 0 });
            }}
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

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="text-[11px] uppercase tracking-[0.06em] text-zinc-400">{label}</div>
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
  const launch = useLaunchForm();
  const { form, setNote } = launch;
  const { name, symbol, description, image, twitter, telegram, website, devBuy, preset, taxBps } = form;
  const holderDividends = form.feeTarget === "holders";
  const feeRecipient = form.feeTarget === "other" ? form.feeRecipient : "";
  const quoteAsset = quoteFor(form);
  /** Set only when someone picks a custom token address; every other launch gets a random salt. */
  const [launchSalt, setLaunchSalt] = useState<`0x${string}` | "">("");
  const [usdPrices, setUsdPrices] = useState<Record<string, number>>(() => mergeUsdPrices(fallbackUsdPrices(), snapshotUsdPrices));
  const session = useWalletSession();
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

    // 2. Wallet and network checks, reported right under the button.
    if (!deployed) {
      setNote({ tone: "error", message: "Launching is paused until the network is ready. Try again in a moment." });
      return;
    }
    if (!walletClient || !account || !provider) {
      setNote({ tone: "error", message: "Connect a wallet to launch your token." });
      session.openLogin();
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
      const gas = await withTimeout(launchContractGas(client, {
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
      setPendingLaunch({ hash, account, sentAt: Date.now() });
      setNote({ tone: "info", message: "Launch sent. Waiting for X Layer to confirm it…" });
      const receipt = await waitForWallet(waitForSuccessfulReceipt(getPublicClient(chainKey), hash, "Transaction"), () => setNote({ tone: "info", message: "Launch sent. X Layer is taking longer than usual to confirm it. Don't launch again." }));
      setPendingLaunch(null);
      launch.finish({ hash, ...(readLaunchedToken(receipt) ?? { address: null, name, symbol, image }) });
      setStatus("");
      onLaunched();
    } catch (err) {
      if (launchSentHash) {
        // The launch was broadcast. It may still confirm, so never say it failed or invite a retry.
        setNote({
          tone: "error",
          message: isRevertError(err)
            ? (setPendingLaunch(null), "The launch transaction failed on X Layer, so no token was created. You can try again.")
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

  return (
    <LaunchWizard
      launch={launch}
      chainKey={chainKey}
      account={account}
      okbBalance={session.balance}
      usdPrices={usdPrices}
      deployed={deployed}
      launching={launching}
      pendingHash={pendingLaunch?.hash ?? null}
      customSalt={launchSalt}
      onCustomSalt={setLaunchSalt}
      onSubmit={() => void submit()}
    />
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
      setTokenBalance(0n);
      return;
    }
    readHolders(chainKey, token.address).then(setHolders).catch(() => setHolders([]));
    if (!account) {
      setTokenBalance(0n);
      return;
    }
    getPublicClient(chainKey)
      .readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [account] })
      .then((bal) => setTokenBalance(bal as bigint))
      .catch(() => setTokenBalance(0n));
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
        chainKey,
        walletClient,
        account,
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
                hint={`${formatQuote(token.price, token.quoteDecimals, 8)} ${token.quoteSymbol}`}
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
        {holders.length === 0 ? (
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
        {tape.length === 0 ? (
          <p className="text-sm text-mute">No recent trades.</p>
        ) : (
          tape.slice(0, 8).map((item) => (
            <div key={`${item.txHash}-${item.kind}`} className="text-sm">
              <div className={`tabular ${item.kind === "buy" ? "text-emerald" : "text-sell"}`}>
                {item.kind} {formatOkb(item.okb)} OKB
              </div>
              <AddressLink address={item.trader} />
            </div>
          ))
        )}
      </aside>
    </div>
  );
}
