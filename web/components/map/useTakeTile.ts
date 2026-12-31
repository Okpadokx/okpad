"use client";

import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { TradeFeedback } from "@/components/TradeFeedbackBanner";
import { useSiteControl } from "@/components/useSiteControl";
import { useWalletSession } from "@/components/WalletSession";
import { needsConfirm, priceToPay, tileName } from "@/lib/burnMap";
import { BURN_MAP_EXAMPLE } from "@/lib/burnMapConfig";
import { READ_TIMEOUT_MS, SENT_NOT_CONFIRMED_MESSAGE, withTimeout } from "@/lib/formErrors";
import { formatTokens } from "@/lib/format";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { pauseReason } from "@/lib/siteControl";
import { computeMinAmountOut, computePriceImpactBps, quoteTrade, readPoolSpotPrice } from "@/lib/trade";
import { balanceProblem, floorUnits, priceMovedAway, readAmount, type TradeStage } from "@/lib/tradeChecks";
import { ensureSelectedChain, hasInjectedWallet, readChainId } from "@/lib/wallet";
import { executeTake, takeErrorMessage } from "@/lib/takeTile";

export const SLIPPAGE_CHOICES = [100, 200, 500] as const;
const REFRESH_MS = 10_000;
const TYPING_MS = 250;
const SLOW_MS = 30_000;

type Quote = { key: string; out: bigint; impactBps: number | null; error: string | null };

/** `price` is the live price of the tile. An amount nobody typed follows it. */
export function useTakeTile({ tile, price, coin, onTaken }: { tile: number; price: () => bigint; coin: TokenRow | null; onTaken: () => void }) {
  const session = useWalletSession();
  const paused = pauseReason(useSiteControl(), "buy");
  const [typed, setTyped] = useState<string | null>(null);
  const [agreed, setAgreed] = useState("");
  const [slippageBps, setSlippageBps] = useState<number>(200);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [okb, setOkb] = useState<bigint | null>(null);
  const [stage, setStage] = useState<TradeStage | null>(null);
  const [slow, setSlow] = useState(false);
  const [feedback, setFeedback] = useState<TradeFeedback | null>(null);
  const [taken, setTaken] = useState<{ tile: number; symbol: string; burned: string | null } | null>(null);
  const [tick, setTick] = useState(0);
  const run = useRef(0);
  const busy = useRef(false);
  const name = tileName(tile);
  const { account } = session;

  const parsed = typed === null ? null : readAmount(typed, "buy", 18, "OKB");
  const nowPrice = price();
  /** What will be sent: the typed amount, or the price rounded up a hair. */
  const amount = parsed === null ? priceToPay(nowPrice) : parsed.ok ? parsed.value : 0n;
  const tooLow = parsed?.ok === true && amount < nowPrice;
  const extra = amount > priceToPay(nowPrice) ? amount - nowPrice : 0n;
  const mustAgree = needsConfirm(amount, nowPrice);
  const agreeKey = `${tile}:${amount}`;
  // The followed price changes all the time, so its quote is asked for in steps and not for every digit.
  const quoteAmount = parsed === null ? (priceToPay(nowPrice) / 10n ** 14n) * 10n ** 14n || amount : amount;
  const quoteKey = coin ? `${coin.address}:${quoteAmount}` : "";

  useEffect(() => {
    if (busy.current) return;
    setTyped(null);
    setFeedback(null);
    setTaken(null);
  }, [tile]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !busy.current) setTick((n) => n + 1);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!account) return setOkb(null);
    let gone = false;
    getPublicClient("mainnet")
      .getBalance({ address: account })
      .then((value) => !gone && setOkb(value))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [account, tick]);

  useEffect(() => {
    if (!coin || quoteAmount <= 0n) return;
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const next = await readQuote(coin, quoteAmount);
        if (!gone) setQuote({ key: quoteKey, ...next, error: next.out > 0n ? null : "That amount is too small to buy anything. Enter more." });
      } catch {
        if (!gone) setQuote((now) => (now?.key === quoteKey && now.out > 0n ? now : { key: quoteKey, out: 0n, impactBps: null, error: "Couldn't get a price for this coin. Trying again." }));
      }
    }, TYPING_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, tick]);

  useEffect(() => {
    setSlow(false);
    if (!stage || stage === "check") return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [stage]);

  useEffect(() => {
    if (account) setFeedback((now) => (now?.tone === "info" && !busy.current ? null : now));
  }, [account]);

  const current = quote && coin && quote.key.startsWith(coin.address + ":") && (parsed === null || quote.key === quoteKey) ? quote : null;
  const out = current?.out ?? 0n;

  /** Frees the button. A request still open in the wallet can go through later, so the message says so. */
  function stopWaiting() {
    const sent = stage === "sent";
    run.current += 1;
    busy.current = false;
    setStage(null);
    setFeedback((now) => ({
      tone: "info",
      message: sent ? SENT_NOT_CONFIRMED_MESSAGE : "Stopped waiting. If the request is still open in your wallet, reject it there before you try again, or both could go through.",
      txHash: sent ? now?.txHash : undefined,
    }));
  }

  async function submit() {
    if (busy.current) return;
    const fail = (message: string, txHash?: `0x${string}`) => setFeedback({ tone: "error", message, txHash });
    if (paused) return fail(paused);
    if (BURN_MAP_EXAMPLE) return fail("This is example data, so nothing can be taken here.");
    if (!session.walletClient || !account || !session.provider) {
      const noExtension = session.authMode === "injected" && !hasInjectedWallet(session.detected);
      setFeedback(
        noExtension
          ? { tone: "error", message: "No wallet found in this browser. Install OKX Wallet or MetaMask, then reload this page.", needsWalletInstall: true }
          : { tone: "info", message: `Connect a wallet to take ${name}. Your choices stay here.` },
      );
      return session.openLogin();
    }
    if (!coin) return fail("Choose the coin you play for.");
    if (parsed && !parsed.ok) return fail(parsed.message);
    const shownPrice = priceToPay(price());
    const value = parsed === null ? shownPrice : amount;
    if (value < shownPrice && value < price()) return fail(`${name} costs ${floorUnits(shownPrice, 18)} OKB right now. Enter at least that.`);
    if (needsConfirm(value, price()) && agreed !== agreeKey) return fail("You are spending much more than the tile costs. Tick the box if that is what you want.");
    if (out <= 0n) return fail(current?.error ?? "Wait a moment for the price.");
    const { provider, walletClient } = session;
    const id = ++run.current;
    const live = () => run.current === id;
    let at: TradeStage = "check";
    let sentHash: `0x${string}` | undefined;
    const go = (next: TradeStage, message: string, txHash?: `0x${string}`, detail?: string) => {
      at = next;
      if (txHash) sentHash = txHash;
      if (!live()) return;
      setStage(next);
      setFeedback({ tone: "info", message, txHash, detail });
    };
    busy.current = true;
    setTaken(null);
    try {
      go("check", "Checking your wallet and the tile…");
      if ((await withTimeout(readChainId(provider), READ_TIMEOUT_MS).catch(() => null)) !== 196) {
        go("switch", "Switch to X Layer in your wallet.");
        await ensureSelectedChain(provider, "mainnet");
        go("check", "Checking your wallet and the tile…");
      }
      const held = await withTimeout(getPublicClient("mainnet").getBalance({ address: account }), READ_TIMEOUT_MS).catch(() => null);
      if (!live()) return;
      setOkb(held);
      const short = balanceProblem({ side: "buy", value, native: true, wallet: { okb: held, quote: null, token: null }, symbol: coin.symbol, quoteSymbol: "OKB", quoteDecimals: 18 });
      if (short) return fail(short);
      const fresh = await withTimeout(readQuote(coin, value), READ_TIMEOUT_MS);
      if (!live()) return;
      if (priceMovedAway((out * value) / quoteAmount, fresh.out, slippageBps)) {
        setQuote({ key: `${coin.address}:${quoteAmount}`, out: (fresh.out * quoteAmount) / value, impactBps: fresh.impactBps, error: null });
        return fail(`The price of ${coin.symbol} moved. You would now burn about ${formatTokens(fresh.out)}. Press again if that is fine.`);
      }
      // The contract's limit is the price on the screen, never the whole amount, so a tile that someone
      // else just took is not bought at its new price without a new press.
      const maxPrice = value < shownPrice ? value : shownPrice;
      const done = await executeTake({
        walletClient,
        account,
        tile,
        coin: coin.address as Address,
        symbol: coin.symbol,
        price: maxPrice,
        value,
        shownOut: fresh.out,
        minCoinsOut: computeMinAmountOut(fresh.out, slippageBps),
        slippageBps,
        onStep: (step) => go(step.stage, step.message, step.txHash, step.detail),
      });
      if (live() || !busy.current) {
        const burned = done.burned !== null ? formatTokens(done.burned) : null;
        setTaken({ tile, symbol: coin.symbol, burned });
        setTyped(null);
        setFeedback({ tone: "success", message: `${name} is yours for ${coin.symbol}.${burned ? ` ${burned} ${coin.symbol} burned.` : ""}`, txHash: done.hash });
      }
      void session.refreshBalance();
      onTaken();
    } catch (err) {
      if (live()) fail(takeErrorMessage(err, { tile: name, symbol: coin.symbol, stage: at }), sentHash);
      onTaken();
    } finally {
      if (live()) {
        busy.current = false;
        setStage(null);
        setTick((n) => n + 1);
      }
    }
  }

  return {
    session, stage, slow, stopWaiting, feedback, taken, submit, paused,
    typed, amount, tooLow, extra, mustAgree,
    problem: parsed && !parsed.ok && typed?.trim() ? parsed.message : null,
    setAmount: (value: string | null) => {
      setTyped(value);
      setFeedback((now) => (now?.tone === "error" ? null : now));
    },
    agreed: agreed === agreeKey,
    setAgreed: (on: boolean) => setAgreed(on ? agreeKey : ""),
    slippageBps, setSlippageBps,
    okb, out,
    minOut: out > 0n ? computeMinAmountOut(out, slippageBps) : 0n,
    impactBps: current?.impactBps ?? null,
    quoteError: current?.error ?? null,
    quoteLoading: Boolean(coin) && amount > 0n && !current,
  };
}

export async function readQuote(coin: TokenRow, amountIn: bigint): Promise<{ out: bigint; impactBps: number | null }> {
  if (BURN_MAP_EXAMPLE) return { out: amountIn * 2_900_000n, impactBps: 40 };
  const [out, poolSpot] = await Promise.all([
    quoteTrade({ chainKey: "mainnet", token: coin.address, factory: coin.factory, quote: coin.quote, extraTaxBps: coin.extraTaxBps, side: "buy", payWithOkb: true, amountIn }),
    readPoolSpotPrice("mainnet", coin.pool, coin.address),
  ]);
  const impactBps = out > 0n && poolSpot ? computePriceImpactBps({ side: "buy", amountIn, quoteOut: out, poolSpot, extraTaxBps: coin.extraTaxBps, useHop: false, hopQuotePerOkb: null }) : null;
  return { out, impactBps };
}
