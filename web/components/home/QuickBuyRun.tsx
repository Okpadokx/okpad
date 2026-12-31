"use client";

import { useEffect, useRef, useState } from "react";
import { isPossibleCopycat } from "@/components/CopycatWarning";
import { useToast } from "@/components/ToastProvider";
import { TradeFeedbackBanner } from "@/components/TradeFeedbackBanner";
import type { QuickBuyRequest } from "@/components/home/useQuickBuy";
import { useTrade } from "@/components/token/useTrade";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { pairCoinOf } from "@/lib/quotes";
import { quickBuyNext } from "@/lib/quickBuy";

/** With no comparable price by then, the buy goes to the normal form. */
const PRICE_WAIT_MS = 10_000;
const link = "text-cobalt underline underline-offset-4";

/**
 * One quick buy. It is the normal trade form without the fields: the same hook reads a fresh price, runs every
 * check and asks the wallet. A coin with a copycat warning or a high price impact is sent to a page that shows it.
 */
export function QuickBuyRun({
  request,
  chainKey,
  onForm,
  onBusy,
  onDone,
  onClose,
}: {
  request: QuickBuyRequest;
  chainKey: ChainKey;
  /** `warned` when the coin may be a copy, so the page has to be the one that says so. */
  onForm: (warned: boolean) => void;
  onBusy: (busy: boolean) => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const { token, okb, slippage } = request;
  const { toast } = useToast();
  const trade = useTrade({ token, chainKey, side: "buy", start: { token: token.address, okb, slippage }, onDone });
  const [copycat, setCopycat] = useState<boolean | "unknown" | null>(null);
  const [late, setLate] = useState(false);
  /** Set once this buy was sent on its way or given up, so it never starts twice. */
  const [settled, setSettled] = useState(false);
  const { stage } = trade;

  useEffect(() => {
    let cancelled = false;
    isPossibleCopycat(token)
      .catch(() => "unknown" as const)
      .then((answer) => {
        if (!cancelled) setCopycat(answer);
      });
    const timer = setTimeout(() => setLate(true), PRICE_WAIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token.address]);

  // Leaving the page while the price is still being checked must not open a wallet later.
  const latest = useRef(trade);
  latest.current = trade;
  useEffect(
    () => () => {
      if (latest.current.stage === "check") latest.current.stopWaiting();
    },
    [],
  );

  const next = quickBuyNext({ copycat, late, quoteOut: trade.quoteOut, quoteFailed: trade.quoteError !== null, priceImpactBps: trade.priceImpactBps });
  useEffect(() => {
    if (settled) return;
    // Something else is already under way for this coin. That one is shown, and nothing new starts.
    if (stage) return setSettled(true);
    if (next === "wait") return;
    setSettled(true);
    if (next === "buy") return void trade.submit();
    if (next === "failed") return;
    onClose();
    if (copycat === "unknown") toast("Could not check this coin for copies.");
    onForm(next === "warned");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, settled, stage]);

  const waiting = !settled || stage !== null;
  useEffect(() => onBusy(waiting), [onBusy, waiting]);

  const answering = stage === "sent" || stage === "approving";
  return (
    <section
      aria-label="Quick buy"
      data-testid="quick-buy-run"
      className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 rounded-xl border border-white/15 bg-card p-4 shadow-lg md:inset-x-auto md:bottom-4 md:right-4 md:w-[360px]"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 break-words font-display text-[15px] font-semibold text-ink">
          Buy {token.symbol} for {okb} OKB
        </h2>
        {stage === null || stage === "check" ? (
          <button
            type="button"
            className="-my-1.5 shrink-0 py-1.5 text-[13px] text-mute hover:text-ink"
            onClick={() => {
              if (stage) trade.stopWaiting();
              onClose();
            }}
          >
            {waiting ? "Cancel" : "Close"}
          </button>
        ) : null}
      </div>
      {trade.quoteOut > 0n && trade.feedback?.tone !== "success" ? (
        <p className="mt-1.5 text-[13px] leading-relaxed text-mute">
          You get about <span className="tabular text-ink">{trade.outText(trade.quoteOut)}</span>, with {pairCoinOf(token) ? "a 1% fee in each of 2 pools" : "a 1% pool fee"} included.
        </p>
      ) : null}
      {trade.feedback ? (
        <TradeFeedbackBanner feedback={trade.feedback} explorer={CHAINS[chainKey].explorer} />
      ) : trade.quoteError ? (
        <p className="mt-3 text-sm leading-relaxed text-sell" role="alert">
          {trade.quoteError}
        </p>
      ) : (
        <p className="mt-3 text-sm text-ink" role="status">
          Checking the coin and the price…
        </p>
      )}
      {stage && trade.slow ? (
        <p className="mt-2 text-[13px] leading-relaxed text-mute">
          {answering ? "This is taking longer than usual." : "Nothing happens until you answer in your wallet."}{" "}
          <button type="button" className={link} onClick={trade.stopWaiting}>
            Stop waiting
          </button>
        </p>
      ) : null}
      {!waiting && trade.feedback?.tone !== "success" ? (
        <button
          type="button"
          className={link + " mt-2 text-[13px]"}
          onClick={() => {
            onClose();
            onForm(false);
          }}
        >
          Open the trade form
        </button>
      ) : null}
    </section>
  );
}
