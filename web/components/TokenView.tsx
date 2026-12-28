"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { encodeFunctionData, formatEther, isAddress, type Address } from "viem";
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
import { APP_SITE_URL, LAUNCHPAD_ADDRESS, LP_LOCKER_ADDRESS, POOL_FEE } from "@/lib/config";
import { CHAINS, explorerAddressUrl, viemChainFor } from "@/lib/chains";
import { formatDexNumber, formatOkb, formatPctChange, formatQuote, formatRelativeTime, formatTokens, formatUsdCompact, formatUsdPrice, formatUsdVolume, parseOkb, pillAddr, shortAddr } from "@/lib/format";
import { quoteKind } from "@/lib/quotes";
import { executeTrade, quoteTrade } from "@/lib/trade";
import { parseMetadata } from "@/lib/metadata";
import { erc20Abi, swapRouterAbi, wokbAbi } from "@/lib/abi";
import { preflightContract } from "@/lib/preflight";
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
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";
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
  const [holders, setHolders] = useState<{ address: Address; balance: bigint }[]>([]);
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [payWithOkb, setPayWithOkb] = useState(true);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("0.1");
  const [slippage, setSlippage] = useState("1");
  const [quote, setQuote] = useState(0n);
  const [tokenBalance, setTokenBalance] = useState(0n);
  const swapAmountRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
  const [status, setStatus] = useState("");
  const [points, setPoints] = useState<SwapPoint[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [market, setMarket] = useState<TokenMarketPayload | null>(null);
  const [marketLoading, setMarketLoading] = useState(false);
  const [watched, setWatched] = useState(false);
  const [holderDividends, setHolderDividends] = useState(false);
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
        try {
          const snapshot = await fetchTokenSnapshot(wallet.chainKey, rawAddress);
          found = snapshot.token;
          deployedNow = snapshot.deployed;
        } catch {
          const state = await readLaunchpadState(wallet.chainKey);
          deployedNow = state.deployed;
          const priced = await attachUsdPrices(wallet.chainKey, state.tokens);
          found = priced.find((row) => row.address.toLowerCase() === rawAddress.toLowerCase()) || null;
        }
        if (cancelled) return;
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

  useEffect(() => {
    if (!token || !chain.wokb) {
      setQuote(0n);
      return;
    }
    let amountWei = 0n;
    try {
      amountWei = parseOkb(amount);
    } catch {
      setQuote(0n);
      return;
    }
    quoteTrade({
      chainKey: wallet.chainKey,
      token: token.address,
      quote: token.quote,
      side,
      payWithOkb,
      amountIn: amountWei,
    }).then(setQuote).catch(() => setQuote(0n));
  }, [amount, side, token, chain.wokb, wallet.chainKey, payWithOkb]);

  async function trade() {
    if (!deployed || !token) return setStatus("Awaiting deployment.");
    if (!wallet.walletClient || !wallet.account || !wallet.provider) return setStatus("Connect a wallet to trade.");
    if (!chain.wokb || !chain.swapRouter02) return setStatus("Uniswap V3 is available on X Layer Mainnet 196.");
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const amountWei = parseOkb(amount);
      if (amountWei <= 0n) throw new Error("Enter an amount greater than 0.");
      const slip = Number(slippage);
      if (!Number.isFinite(slip) || slip < 0 || slip > 50) throw new Error("Slippage must be between 0 and 50.");
      const minOut = (quote * BigInt(Math.floor((100 - slip) * 100))) / 10_000n;
      const client = getPublicClient(wallet.chainKey);
      if (quoteKind(token.quote) !== "okb" || token.extraTaxBps > 0) {
        await executeTrade({
          chainKey: wallet.chainKey,
          walletClient: wallet.walletClient,
          account: wallet.account,
          token: token.address,
          quote: token.quote,
          extraTaxBps: token.extraTaxBps,
          side,
          payWithOkb,
          amountIn: amountWei,
          minOut,
        });
        setStatus(side === "buy" ? "Buy submitted." : "Sell submitted.");
        return;
      }
      if (side === "buy") {
        const balance = await client.getBalance({ address: wallet.account });
        if (balance < amountWei) throw new Error("Insufficient OKB balance.");
        await preflightContract(client, {
          account: wallet.account,
          address: chain.wokb,
          abi: wokbAbi,
          functionName: "deposit",
          value: amountWei,
        });
        const depositHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: chain.wokb,
          abi: wokbAbi,
          functionName: "deposit",
          value: amountWei,
        });
        await client.waitForTransactionReceipt({ hash: depositHash });
        await preflightContract(client, {
          account: wallet.account,
          address: chain.wokb,
          abi: wokbAbi,
          functionName: "approve",
          args: [chain.swapRouter02, amountWei],
        });
        const approveHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: chain.wokb,
          abi: wokbAbi,
          functionName: "approve",
          args: [chain.swapRouter02, amountWei],
        });
        await client.waitForTransactionReceipt({ hash: approveHash });
        const buyArgs = [
          {
            tokenIn: chain.wokb,
            tokenOut: token.address,
            fee: POOL_FEE,
            recipient: wallet.account,
            amountIn: amountWei,
            amountOutMinimum: minOut > 0n ? minOut : 1n,
            sqrtPriceLimitX96: 0n,
          },
        ] as const;
        await preflightContract(client, {
          account: wallet.account,
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInputSingle",
          args: buyArgs,
        });
        const buyHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "exactInputSingle",
          args: buyArgs,
        });
        await client.waitForTransactionReceipt({ hash: buyHash });
      } else {
        if (tokenBalance < amountWei) throw new Error("Insufficient token balance.");
        await preflightContract(client, {
          account: wallet.account,
          address: token.address,
          abi: erc20Abi,
          functionName: "approve",
          args: [chain.swapRouter02, amountWei],
        });
        const approveHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: token.address,
          abi: erc20Abi,
          functionName: "approve",
          args: [chain.swapRouter02, amountWei],
        });
        await client.waitForTransactionReceipt({ hash: approveHash });
        const minSellOut = minOut > 0n ? minOut : 1n;
        const sellArgs = [
          [
            encodeFunctionData({
              abi: swapRouterAbi,
              functionName: "exactInputSingle",
              args: [
                {
                  tokenIn: token.address,
                  tokenOut: chain.wokb,
                  fee: POOL_FEE,
                  recipient: "0x0000000000000000000000000000000000000002",
                  amountIn: amountWei,
                  amountOutMinimum: minSellOut,
                  sqrtPriceLimitX96: 0n,
                },
              ],
            }),
            encodeFunctionData({
              abi: swapRouterAbi,
              functionName: "unwrapWETH9",
              args: [minSellOut, wallet.account],
            }),
          ],
        ] as const;
        await preflightContract(client, {
          account: wallet.account,
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "multicall",
          args: sellArgs,
        });
        const sellHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: chain.swapRouter02,
          abi: swapRouterAbi,
          functionName: "multicall",
          args: sellArgs,
        });
        await client.waitForTransactionReceipt({ hash: sellHash });
      }
      setStatus(side === "buy" ? "Buy submitted." : "Sell submitted.");
    } catch (err) {
      setStatus(walletErrorMessage(err, "Trade failed"));
    }
  }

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
      <main className="mx-auto max-w-6xl px-3 py-4 pb-28 sm:px-4 sm:pb-4">
        {status || wallet.status ? (
          <p className="mb-3 rounded border border-line bg-card px-3 py-2 text-sm" role="status">
            {status || wallet.status}
          </p>
        ) : null}
        {!valid ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Invalid address</h1>
            <p className="mt-2 text-sm text-mute">This token URL is not a valid EVM address.</p>
          </section>
        ) : !loaded ? (
          <p className="text-sm text-mute">Reading token.</p>
        ) : !token ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Token not found</h1>
            <p className="mt-2 text-sm text-mute">
              {deployed ? "This address is not a launch on the current deployment." : "Awaiting deployment. Token count is 0."}
            </p>
          </section>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
            <section className="panel rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <TokenAvatar symbol={token.symbol} address={token.address} image={meta?.image} size={48} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h1 className="font-display text-lg font-semibold">
                      {token.name} <span className="text-mute">{token.symbol}</span>
                    </h1>
                    <button
                      type="button"
                      aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
                      aria-pressed={watched}
                      className={`rounded-lg border px-2 py-1 text-sm ${watched ? "border-lime text-lime" : "border-line text-mute"}`}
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
                  hint={`${formatQuote(token.price, token.quoteDecimals, 8)} ${token.quoteSymbol}`}
                />
                <Stat
                  label="24h Volume"
                  value={formatUsdVolume(volume24hUsd)}
                  hint={`${txns24h.buys}B / ${txns24h.sells}S`}
                />
                <Stat
                  label="24h Change"
                  value={formatPctChange(priceChange24hPct)}
                  hint={`Uniswap V3 1% · ${token.quoteSymbol}`}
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
              <div className="mt-4">
                <PriceChart
                  candles={market?.ohlcv ?? []}
                  points={points}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  loading={marketLoading}
                />
              </div>
              <div id="token-swap-panel" className="mt-4 grid scroll-mt-28 grid-cols-2 gap-2">
                <button className={`rounded-xl px-3 py-2 text-sm font-semibold ${side === "buy" ? "bg-cta hover:bg-cta-hover text-cta-ink" : "border border-line text-mute"}`} onClick={() => setSide("buy")}>
                  Buy
                </button>
                <button className={`rounded-xl px-3 py-2 text-sm font-semibold ${side === "sell" ? "bg-sell text-paper" : "border border-line text-mute"}`} onClick={() => setSide("sell")}>
                  Sell
                </button>
              </div>
              {quoteKind(token.quote) !== "okb" ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button type="button" className={`rounded border px-2.5 py-1 text-xs ${payWithOkb ? "border-ink bg-ink text-paper" : "border-line text-mute"}`} onClick={() => setPayWithOkb(true)}>
                    Pay with OKB
                  </button>
                  <button type="button" className={`rounded border px-2.5 py-1 text-xs ${!payWithOkb ? "border-ink bg-ink text-paper" : "border-line text-mute"}`} onClick={() => setPayWithOkb(false)}>
                    Pay with {token.quoteSymbol}
                  </button>
                </div>
              ) : null}
              <label className="mt-3 block text-sm text-mute">
                {side === "buy" ? (payWithOkb || quoteKind(token.quote) === "okb" ? "OKB amount" : `${token.quoteSymbol} amount`) : "Token amount"}
                <input
                  ref={swapAmountRef}
                  id="token-swap-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-ink"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {side === "buy"
                  ? ["0.1", "0.5", "1", "5"].map((value) => (
                      <button key={value} className="rounded border border-line px-2.5 py-1 text-xs tabular text-mute" onClick={() => setAmount(value)}>
                        {value} OKB
                      </button>
                    ))
                  : [25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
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
              <div className="mt-2 flex flex-wrap gap-1.5">
                {["0.5", "1", "3"].map((value) => (
                  <button
                    key={value}
                    className={`rounded border px-2.5 py-1 text-xs tabular ${slippage === value ? "border-ink text-ink" : "border-line text-mute"}`}
                    onClick={() => setSlippage(value)}
                  >
                    {value}%
                  </button>
                ))}
              </div>
              <div className="mt-3 rounded-xl border border-line bg-raised p-3 text-sm tabular">
                Quoted out: {side === "buy" ? formatTokens(quote) : `${formatQuote(quote, payWithOkb || quoteKind(token.quote) === "okb" ? 18 : token.quoteDecimals)} ${payWithOkb || quoteKind(token.quote) === "okb" ? "OKB" : token.quoteSymbol}`}
              </div>
              <button className={`mt-3 w-full rounded-xl px-3 py-2 text-sm font-semibold ${side === "buy" ? "bg-cta hover:bg-cta-hover text-cta-ink" : "bg-sell text-paper"}`} onClick={trade}>
                {side === "buy" ? "Buy on Uniswap V3" : "Sell on Uniswap V3"}
              </button>
            </section>
            <aside className="grid gap-4">
              {holderDividends ? <HolderDividendsPanel token={token} onStatus={setStatus} /> : null}
              <section className="panel rounded-2xl p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Top Holders</h2>
                  <span className="tabular text-xs text-mute">Top 10: {top10Pct}%</span>
                </div>
                {displayHolders.length === 0 ? (
                  <p className="text-sm text-mute">{marketLoading ? "Scanning holders…" : "No holder balances found."}</p>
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
              <section className="panel rounded-2xl p-3">
                <h2 className="mb-2 text-sm font-semibold">Trade tape</h2>
                {market && market.trades.length > 0 ? (
                  market.trades.slice(0, 15).map((item) => (
                    <div key={`${item.txHash}-${item.kind}`} className="border-b border-line py-2 text-sm last:border-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`tabular font-medium ${item.kind === "buy" ? "text-emerald" : "text-sell"}`}>
                          {item.kind === "buy" ? "Buy" : "Sell"} {formatUsdVolume(item.volumeUsd)}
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
                  <p className="text-sm text-mute">{marketLoading ? "Loading trades…" : "No trades recorded yet."}</p>
                ) : (
                  tape.slice(0, 12).map((item) => (
                    <div key={`${item.txHash}-${item.kind}`} className="border-b border-line py-2 text-sm last:border-0">
                      <div className={`tabular ${item.kind === "buy" ? "text-emerald" : "text-sell"}`}>
                        {item.kind === "buy" ? "Buy" : "Sell"} {formatOkb(item.okb)} OKB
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
      {token ? (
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
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card/95 backdrop-blur sm:hidden"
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
  const toneClass = tone === "up" ? "text-emerald" : tone === "down" ? "text-sell" : "";
  return (
    <div className="rounded-xl border border-line bg-raised px-3 py-2.5">
      <div className="text-[11px] text-mute">{label}</div>
      <div className={`tabular mt-1 text-sm font-medium ${toneClass}`}>{value}</div>
      {hint ? <div className="tabular mt-0.5 text-[11px] text-mute">{hint}</div> : null}
    </div>
  );
}
