"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TradeFeedback } from "@/components/TradeFeedbackBanner";
import { useSiteControl } from "@/components/useSiteControl";
import { useWalletSession } from "@/components/WalletSession";
import { erc20Abi } from "@/lib/abi";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { isReplacedError, isRevertError, READ_TIMEOUT_MS, SENT_NOT_CONFIRMED_MESSAGE, withTimeout } from "@/lib/formErrors";
import { formatQuote, formatTokens } from "@/lib/format";
import { forgetPendingTrade, readWalletPendingTrade, rememberPendingTrade, type PendingTrade } from "@/lib/pendingTrade";
import { quoteKind } from "@/lib/quotes";
import { waitForSuccessfulReceipt } from "@/lib/receipts";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { pauseReason } from "@/lib/siteControl";
import { findSuite } from "@/lib/suites";
import {
  computeMinAmountOut,
  computePriceImpactBps,
  executeTrade,
  MAX_SLIPPAGE_PCT,
  MIN_SLIPPAGE_PCT,
  parseSlippageBps,
  quoteTrade,
  readHopSpotQuotePerOkb,
  readPoolSpotPrice,
} from "@/lib/trade";
import {
  balanceProblem,
  floorUnits,
  maxOkbSpend,
  poolEmptyMessage,
  priceMovedAway,
  readAmount,
  tradeDoneMessage,
  tradeErrorMessage,
  type TradeSide,
  type TradeStage,
  type Wallet,
} from "@/lib/tradeChecks";
import { readTradeResult } from "@/lib/tradeReceipt";
import { ensureSelectedChain, hasInjectedWallet, readChainId } from "@/lib/wallet";

/** Prices and balances are read again this often while the page is visible. */
const REFRESH_MS = 12_000;
const TYPING_MS = 250;
/** After this long waiting on the wallet or the network, the panel offers to stop waiting. */
const SLOW_MS: Partial<Record<TradeStage, number>> = { switch: 25_000, approve: 25_000, sign: 25_000, approving: 60_000, sent: 60_000 };
const EMPTY_WALLET: Wallet = { okb: null, quote: null, token: null };

/** A small OKB buy is filled in so a price shows straight away. Pair tokens differ too much in value for that. */
function startAmounts(token: TokenRow): Record<TradeSide, string> {
  return { buy: quoteKind(token.quote) === "okb" || token.extraTaxBps === 0 ? "0.1" : "", sell: "" };
}

type Quote = { key: string; out: bigint; error: string | null };

export function useTrade({ token, chainKey, side, onDone }: { token: TokenRow; chainKey: ChainKey; side: TradeSide; onDone?: () => void }) {
  const session = useWalletSession();
  const paused = pauseReason(useSiteControl(), side);
  const chain = CHAINS[chainKey];
  const [amounts, setAmounts] = useState<Record<TradeSide, string>>(() => startAmounts(token));
  const [wantsOkb, setWantsOkb] = useState(true);
  const [slippage, setSlippage] = useState("1");
  const [quote, setQuote] = useState<Quote>({ key: "", out: 0n, error: null });
  const [poolSpot, setPoolSpot] = useState<{ sqrtPriceX96: bigint; tokenIsToken0: boolean } | null>(null);
  const [hopQuotePerOkb, setHopQuotePerOkb] = useState<bigint | null>(null);
  const [balances, setBalances] = useState<Wallet>(EMPTY_WALLET);
  const [feedback, setFeedback] = useState<TradeFeedback | null>(null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [stage, setStage] = useState<TradeStage | null>(null);
  const [slow, setSlow] = useState(false);
  const [tick, setTick] = useState(0);
  const [pendingCheck, setPendingCheck] = useState(0);
  /** The trade on screen. An older one that finishes later can't overwrite a newer one. */
  const run = useRef(0);
  const busy = useRef(false);
  const sent = useRef<`0x${string}` | undefined>(undefined);

  const pairIsOkb = quoteKind(token.quote) === "okb";
  const hopDisabledForTax = !pairIsOkb && token.extraTaxBps > 0;
  const payWithOkb = hopDisabledForTax ? false : wantsOkb;
  const useHop = payWithOkb && !pairIsOkb;
  /** OKB itself moves, not an ERC-20. */
  const native = pairIsOkb || payWithOkb;
  const moneySymbol = native ? "OKB" : token.quoteSymbol;
  const moneyDecimals = native ? 18 : token.quoteDecimals;
  const inputDecimals = side === "buy" ? moneyDecimals : 18;
  const amount = amounts[side];
  const unit = side === "buy" ? moneySymbol : token.symbol;
  const parsed = readAmount(amount, side, inputDecimals, unit, !native && quoteKind(token.quote) === "coin");
  const amountIn = parsed.ok ? parsed.value : 0n;
  const quoteKey = [token.address, side, native, amountIn].join(":");
  const account = session.account;

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !busy.current) setTick((n) => n + 1);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  // A different token starts clean.
  useEffect(() => {
    setAmounts(startAmounts(token));
    setFeedback(null);
    setBalances(EMPTY_WALLET);
    setPoolSpot(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token.address]);

  useEffect(() => {
    let cancelled = false;
    void readPoolSpotPrice(chainKey, token.pool, token.address).then((spot) => {
      if (!cancelled) setPoolSpot(spot);
    });
    if (useHop) {
      void readHopSpotQuotePerOkb(chainKey, token.quote).then((rate) => {
        if (!cancelled) setHopQuotePerOkb(rate);
      });
    } else setHopQuotePerOkb(null);
    return () => {
      cancelled = true;
    };
  }, [chainKey, token.pool, token.address, token.quote, useHop, tick]);

  const readBalances = useCallback(async (): Promise<Wallet> => {
    if (!account) return EMPTY_WALLET;
    const client = getPublicClient(chainKey);
    const of = (address: `0x${string}`) =>
      (client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [account] }) as Promise<bigint>).catch(() => null);
    const [okb, held, quoteHeld] = await withTimeout(
      Promise.all([client.getBalance({ address: account }).catch(() => null), of(token.address), pairIsOkb ? null : of(token.quote)]),
      READ_TIMEOUT_MS,
    );
    return { okb, token: held, quote: quoteHeld };
  }, [account, chainKey, pairIsOkb, token.address, token.quote]);

  useEffect(() => {
    let cancelled = false;
    readBalances()
      .then((next) => {
        if (!cancelled) setBalances(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [readBalances, tick]);

  const fetchQuote = useCallback(
    () =>
      withTimeout(
        quoteTrade({
          chainKey,
          token: token.address,
          factory: token.factory,
          quote: token.quote,
          extraTaxBps: token.extraTaxBps,
          side,
          payWithOkb,
          amountIn,
        }),
        READ_TIMEOUT_MS,
      ),
    [amountIn, chainKey, payWithOkb, side, token.address, token.extraTaxBps, token.factory, token.quote],
  );

  const quoteProblem = useCallback(
    (err: unknown) =>
      side === "sell" && token.poolQuoteBalance === 0n
        ? poolEmptyMessage(token.symbol, moneySymbol)
        : tradeErrorMessage(err, { side, symbol: token.symbol, payout: moneySymbol, stage: "check" }).replace(
            /^The (buy|sell) didn't go through\. Nothing was (bought|sold)\. Try again in a moment\.$/,
            "Couldn't get a price for this amount. Try again in a moment.",
          ),
    [moneySymbol, side, token.poolQuoteBalance, token.symbol],
  );

  useEffect(() => {
    if (amountIn <= 0n) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchQuote()
        .then((out) => {
          if (!cancelled) setQuote({ key: quoteKey, out, error: out > 0n ? null : "That amount is too small to trade. Enter more." });
        })
        .catch((err) => {
          if (!cancelled) setQuote({ key: quoteKey, out: 0n, error: quoteProblem(err) });
        });
    }, TYPING_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [amountIn, fetchQuote, quoteKey, quoteProblem, tick]);

  // Connecting answers the "connect a wallet" note, so it goes away by itself.
  useEffect(() => {
    if (account) setFeedback((now) => (now?.tone === "info" && !busy.current ? null : now));
  }, [account]);

  useEffect(() => {
    setSlow(false);
    const wait = stage ? SLOW_MS[stage] : undefined;
    if (!wait) return;
    const timer = setTimeout(() => setSlow(true), wait);
    return () => clearTimeout(timer);
  }, [stage]);

  const current = quote.key === quoteKey ? quote : null;
  const quoteOut = current?.out ?? 0n;
  const slippageBps = parseSlippageBps(slippage);
  const priceImpactBps =
    amountIn > 0n && quoteOut > 0n
      ? computePriceImpactBps({
          side,
          amountIn,
          quoteOut,
          poolSpot,
          extraTaxBps: token.extraTaxBps,
          useHop,
          hopQuotePerOkb,
        })
      : null;

  const outText = useCallback(
    (value: bigint) => (side === "buy" ? `${formatTokens(value)} ${token.symbol}` : `${formatQuote(value, moneyDecimals)} ${moneySymbol}`),
    [moneyDecimals, moneySymbol, side, token.symbol],
  );
  /** What a confirmed trade did, from its receipt. */
  const doneMessage = (logs: Parameters<typeof readTradeResult>[0], from: Pick<PendingTrade, "side" | "paid" | "native">, trader: `0x${string}`) => {
    const result = readTradeResult(logs, {
      side: from.side,
      account: trader,
      token: token.address,
      quote: token.quote,
      wokb: chain.wokb ?? token.quote,
      native: from.native,
      taxRouter: findSuite(token.factory)?.taxRouter,
    });
    const out = result.paidOut === null ? null : from.native ? `${formatQuote(result.paidOut, 18)} OKB` : `${formatQuote(result.paidOut, token.quoteDecimals)} ${token.quoteSymbol}`;
    return tradeDoneMessage(from.side, result.tokens !== null ? formatTokens(result.tokens) : null, token.symbol, from.side === "buy" ? from.paid : out);
  };

  // A trade sent before this page was reloaded or left. Until X Layer answers, the button waits as it did then.
  useEffect(() => {
    if (!account || busy.current) return;
    const pending = readWalletPendingTrade(account, chainKey);
    if (!pending) return;
    const id = ++run.current;
    const live = () => run.current === id;
    busy.current = true;
    sent.current = pending.hash;
    setStage("sent");
    const sameToken = pending.token.toLowerCase() === token.address.toLowerCase();
    setFeedback({ tone: "info", message: sameToken ? `Your last ${pending.side} of ${token.symbol} was sent. Waiting for X Layer to confirm.` : "An earlier trade was sent. Waiting for X Layer to confirm.", txHash: pending.hash });
    let resolved = false;
    waitForSuccessfulReceipt(getPublicClient(chainKey), pending.hash, "Trade")
      .then((receipt) => {
        resolved = true;
        forgetPendingTrade(pending.hash, account, chainKey);
        if (!live()) return;
        setFeedback({ tone: "success", message: sameToken ? doneMessage(receipt.logs, pending, account) : "Your earlier trade was confirmed.", txHash: receipt.transactionHash });
        onDone?.();
      })
      .catch((err) => {
        if (isRevertError(err) || isReplacedError(err)) {
          resolved = true;
          forgetPendingTrade(pending.hash, account, chainKey);
        }
        if (live()) setFeedback({ tone: "error", message: tradeErrorMessage(err, { side: pending.side, symbol: token.symbol, payout: moneySymbol, stage: "sent" }), txHash: pending.hash });
      })
      .finally(() => {
        if (!live()) return;
        busy.current = false;
        setStage(null);
        setTick((n) => n + 1);
        const next = resolved ? readWalletPendingTrade(account, chainKey) : null;
        if (next && next.hash.toLowerCase() !== pending.hash.toLowerCase()) setPendingCheck((n) => n + 1);
      });
    return () => {
      // Another wallet or token is on screen now, so this one no longer holds the button.
      if (!live()) return;
      run.current += 1;
      busy.current = false;
      setStage(null);
      setFeedback(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, chainKey, token.address, pendingCheck]);

  const inText = (value: bigint) => `${floorUnits(value, inputDecimals, side === "buy" ? 6 : 2)} ${unit}`;

  function setAmount(value: string) {
    setAmounts((all) => ({ ...all, [side]: value }));
    setAmountInvalid(false);
    setFeedback((now) => (now?.tone === "error" ? null : now));
  }

  /** Frees the button. A request still open in the wallet can go through later, so the message says so. */
  function stopWaiting() {
    const wasSent = stage === "sent";
    // A broadcast can still confirm after the user stops waiting. Keep its hash.
    run.current += 1;
    busy.current = false;
    setStage(null);
    setFeedback((now) => ({
      tone: "info",
      message: wasSent
        ? SENT_NOT_CONFIRMED_MESSAGE
        : "Stopped waiting. If the request is still open in your wallet, reject it there before you try again, or both could go through.",
      txHash: wasSent ? now?.txHash : undefined,
    }));
  }

  async function submit() {
    if (busy.current) return;
    const fail = (message: string, more: Partial<TradeFeedback> = {}) => setFeedback({ tone: "error", message, ...more });
    if (paused) return fail(paused);
    if (!session.walletClient || !account || !session.provider) {
      const noExtension = session.authMode === "injected" && !hasInjectedWallet(session.detected);
      setFeedback(
        noExtension
          ? { tone: "error", message: "No wallet found in this browser. Install OKX Wallet or MetaMask, then reload this page.", needsWalletInstall: true }
          : { tone: "info", message: "Connect a wallet to trade. The amount you typed stays here." },
      );
      session.openLogin();
      return;
    }
    const pending = readWalletPendingTrade(account, chainKey);
    if (pending) {
      setFeedback({ tone: "info", message: "An earlier trade was sent. Waiting for X Layer to confirm.", txHash: pending.hash });
      setPendingCheck((n) => n + 1);
      return;
    }
    if (!parsed.ok) {
      setAmountInvalid(true);
      return fail(parsed.message);
    }
    if (slippageBps === null) return fail(`Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`);

    const { provider, walletClient } = session;
    const id = ++run.current;
    const live = () => run.current === id;
    sent.current = undefined;
    let at = "check" as TradeStage;
    let approved = false;
    let sentHash: `0x${string}` | undefined;
    const go = (next: TradeStage, message: string, txHash?: `0x${string}`, detail?: string) => {
      if (next === "approving") approved = true;
      at = next;
      if (next === "sent" && txHash) {
        sent.current = txHash;
        rememberPendingTrade({ hash: txHash, account, chainKey, token: token.address, side, paid: inText(amountIn), native, sentAt: Date.now() });
      }
      if (next === "sent") sentHash = txHash;
      if (!live()) {
        // Someone stopped waiting. What is already out runs on, but the wallet is not opened again for it.
        if (next === "sent" || next === "approving") return;
        throw new Error("Stopped by the person trading");
      }
      setStage(next);
      setFeedback({ tone: "info", message, txHash, detail });
    };
    busy.current = true;
    try {
      go("check", "Checking your wallet and the price…");
      const chainId = await withTimeout(readChainId(provider), READ_TIMEOUT_MS).catch(() => null);
      if (chainId !== chain.id) {
        go("switch", "Switch to X Layer in your wallet.");
        // Privy's own switch hides a refusal, so the wallet is asked directly.
        await ensureSelectedChain(provider, chainKey);
        go("check", "Checking your wallet and the price…");
      }
      const held = await readBalances();
      if (!live()) return;
      setBalances(held);
      const short = balanceProblem({
        side,
        value: amountIn,
        native,
        wallet: held,
        symbol: token.symbol,
        quoteSymbol: token.quoteSymbol,
        quoteDecimals: token.quoteDecimals,
      });
      if (short) {
        setAmountInvalid(true);
        return fail(short);
      }
      let liveQuote = 0n;
      try {
        liveQuote = await fetchQuote();
      } catch (err) {
        if (!live()) return;
        const message = quoteProblem(err);
        setQuote({ key: quoteKey, out: 0n, error: null });
        return fail(message);
      }
      if (!live()) return;
      if (liveQuote <= 0n) return fail("That amount is too small to trade. Enter more.");
      setQuote({ key: quoteKey, out: liveQuote, error: null });
      if (priceMovedAway(quoteOut, liveQuote, slippageBps)) {
        return fail(`The price moved. You would now get about ${outText(liveQuote)}. Press ${side === "buy" ? "Buy" : "Sell"} again if that is fine.`);
      }
      const minOut = computeMinAmountOut(liveQuote, slippageBps);
      const earlier = readWalletPendingTrade(account, chainKey);
      if (earlier) {
        setFeedback({ tone: "info", message: "An earlier trade was sent. Waiting for X Layer to confirm.", txHash: earlier.hash });
        return;
      }
      const { hash, receipt } = await executeTrade({
        chainKey,
        walletClient,
        account,
        token: token.address,
        factory: token.factory,
        quote: token.quote,
        extraTaxBps: token.extraTaxBps,
        side,
        payWithOkb,
        amountIn,
        minOut,
        slippageBps,
        symbol: token.symbol,
        quoteDecimals: token.quoteDecimals,
        onStep: (step) => go(step.stage, step.message, step.txHash, step.detail),
      });
      forgetPendingTrade(sentHash, account, chainKey);
      // An older run must not clear the current form.
      if (live()) {
        setFeedback({ tone: "success", message: doneMessage(receipt.logs, { side, paid: inText(amountIn), native }, account), txHash: hash });
        setAmounts((all) => ({ ...all, [side]: "" }));
      }
      void session.refreshBalance();
      onDone?.();
    } catch (err) {
      if (isRevertError(err) || isReplacedError(err)) forgetPendingTrade(sentHash, account, chainKey);
      if (live()) fail(tradeErrorMessage(err, { side, symbol: token.symbol, payout: moneySymbol, stage: at, approved }), { txHash: sentHash });
    } finally {
      if (live()) {
        busy.current = false;
        setStage(null);
        setTick((n) => n + 1);
      }
    }
  }

  /** What 100% or Max means: every token, or all OKB except a little for the network fee. */
  const spendable = side === "sell" ? balances.token : native ? (balances.okb === null ? null : maxOkbSpend(balances.okb)) : balances.quote;

  return {
    session,
    amount,
    setAmount,
    amountInvalid,
    unit,
    inputDecimals,
    spendable,
    held: side === "sell" ? balances.token : native ? balances.okb : balances.quote,
    pairIsOkb,
    hopDisabledForTax,
    payWithOkb,
    setPayWithOkb: (next: boolean) => {
      setWantsOkb(next);
      setAmounts((all) => ({ ...all, buy: next ? "0.1" : "" }));
      setFeedback(null);
    },
    native,
    slippage,
    setSlippage,
    slippageBps,
    parsed,
    quoteOut,
    quoteError: current?.error ?? null,
    quoteLoading: amountIn > 0n && !current,
    minOut: quoteOut > 0n && slippageBps !== null ? (quoteOut * BigInt(10_000 - slippageBps)) / 10_000n : 0n,
    outText,
    priceImpactBps,
    stage,
    slow,
    stopWaiting,
    feedback,
    clearFeedback: () => {
      if (!busy.current) setFeedback(null);
      setAmountInvalid(false);
    },
    submit,
  };
}
