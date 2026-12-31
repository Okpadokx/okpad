"use client";

import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

import { useEffect, type RefObject } from "react";
import { TradeFeedbackBanner } from "@/components/TradeFeedbackBanner";
import { useTrade } from "@/components/token/useTrade";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { pairCoinOf } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { HIGH_PRICE_IMPACT_BPS, MAX_SLIPPAGE_PCT, MIN_SLIPPAGE_PCT, taxedHopBlockedMessage } from "@/lib/trade";
import { floorUnits, type TradeSide, type TradeStage } from "@/lib/tradeChecks";

const OKB_AMOUNTS = ["0.1", "0.5", "1", "5"];
const PARTS = [25, 50, 75, 100];

const chip = "tap rounded-lg border px-3 text-xs transition-colors sm:min-h-8";
const chipOff = "border-line text-mute hover:border-white/25 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45";
const chipOn = "border-ink bg-white/10 text-ink";

function busyLabel(stage: TradeStage, t: (key: "runtime.checkingThePrice" | "launch_LaunchWizard.waitingForXLayer" | "runtime.openYourWalletToContinue") => string): string {
  if (stage === "check") return t("runtime.checkingThePrice");
  if (stage === "sent" || stage === "approving") return t("launch_LaunchWizard.waitingForXLayer");
  return t("runtime.openYourWalletToContinue");
}

/** Buy and sell for one token. The token page and the Trade tab both use this. */
export function TradePanel({
  token,
  chainKey,
  side,
  onSide,
  amountRef,
  onDone,
  onBusyChange,
}: {
  token: TokenRow;
  chainKey: ChainKey;
  side: TradeSide;
  onSide: (side: TradeSide) => void;
  amountRef?: RefObject<HTMLInputElement | null>;
  onDone?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t, tx, locale } = useLocale();
  const trade = useTrade({ token, chainKey, side, onDone });
  const { session, stage, hopDisabledForTax, payWithOkb, slippage, slippageBps, unit } = trade;
  const busy = Boolean(stage);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const buying = side === "buy";
  const connected = Boolean(session.account);
  const wrongNetwork = connected && session.walletChainId !== null && session.walletChainId !== CHAINS[chainKey].id;
  const impact = trade.priceImpactBps;
  const slippageInvalid = slippageBps === null;
  const action = locale === "en" ? side : t(buying ? "token_PhoneBar.buy" : "token_PhoneBar.sell");
  const name = t(buying ? "token_TradePanel.buy" : "token_TradePanel.sell") + token.symbol;
  const label = stage
    ? busyLabel(stage, t)
    : session.loginPending
      ? t("token_TradePanel.openingSignIn")
      : !connected
        ? t("runtime.connectWalletTo2", { v0: action })
        : wrongNetwork
          ? t("runtime.switchNetworkAnd2", { v0: action })
          : name;

  function pickSide(next: TradeSide) {
    if (stage) return;
    onSide(next);
    trade.clearFeedback();
  }

  return (
    <form
      aria-busy={busy}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void trade.submit();
      }}
    >
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-line p-1" role="group" aria-label={t("token_TradePanel.buyOrSell")}>
        <button
          type="button"
          aria-pressed={buying}
          disabled={Boolean(stage)}
          className={`tap rounded-lg px-3 text-sm font-semibold transition-colors ${buying ? "bg-cta text-cta-ink" : "text-mute hover:text-ink"}`}
          onClick={() => pickSide("buy")}
        >
          <T k="token_PhoneBar.buy" />
        </button>
        <button
          type="button"
          aria-pressed={!buying}
          disabled={Boolean(stage)}
          className={`tap rounded-lg px-3 text-sm font-semibold transition-colors ${buying ? "text-mute hover:text-ink" : "bg-sell text-paper"}`}
          onClick={() => pickSide("sell")}
        >
          <T k="token_PhoneBar.sell" />
        </button>
      </div>

      {trade.pairIsOkb ? null : (
        <div className="mt-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t(buying ? "token_TradePanel.payWith" : "token_TradePanel.getPaidIn")}>
            <button
              type="button"
              disabled={Boolean(stage) || hopDisabledForTax}
              data-testid="pay-with-okb"
              aria-pressed={payWithOkb}
              className={`${chip} ${payWithOkb ? chipOn : chipOff}`}
              onClick={() => trade.setPayWithOkb(true)}
            >
              {t(buying ? "token_TradePanel.payWithOkb" : "token_TradePanel.getOkb")}
            </button>
            <button
              type="button"
              disabled={Boolean(stage)}
              data-testid="pay-with-quote"
              aria-pressed={!payWithOkb}
              className={`${chip} ${payWithOkb ? chipOff : chipOn}`}
              onClick={() => trade.setPayWithOkb(false)}
            >
              {t(buying ? "token_TradePanel.payWith2" : "token_TradePanel.get")}
              {token.quoteSymbol}
            </button>
          </div>
          {hopDisabledForTax ? (
            <p className="mt-1.5 text-xs leading-relaxed text-mute" data-testid="taxed-hop-note">
              {tx(taxedHopBlockedMessage(token.quoteSymbol, token.extraTaxBps))}
            </p>
          ) : null}
        </div>
      )}

      <div className="mt-3.5 flex items-baseline justify-between gap-3 text-[13px] text-mute">
        <label htmlFor="trade-amount">{t(buying ? "token_TradePanel.youPay" : "token_TradePanel.youSell")}</label>
        {connected && trade.held !== null ? (
          <span className="tabular truncate" data-testid="trade-balance">
            {t("token_TradePanel.youHave", { v0: floorUnits(trade.held, trade.inputDecimals, buying ? 4 : 2) })}
          </span>
        ) : null}
      </div>
      <div
        className={`mt-1 flex items-center rounded-xl border bg-[#090c12] focus-within:border-emerald ${trade.amountInvalid ? "border-sell" : "border-white/15"}`}
      >
        <input
          ref={amountRef}
          id="trade-amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-invalid={trade.amountInvalid || undefined}
          aria-describedby="trade-feedback"
          className="tabular h-12 min-w-0 flex-1 rounded-xl border-0 bg-transparent px-3 text-lg text-ink !shadow-none"
          value={trade.amount}
          readOnly={Boolean(stage)}
          onChange={(event) => trade.setAmount(event.target.value)}
        />
        <span className="max-w-[40%] shrink-0 truncate pr-3 text-sm text-mute">{unit}</span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5" role="group" aria-label={t("token_TradePanel.quickAmounts")}>
        {buying && trade.native
          ? OKB_AMOUNTS.map((value) => (
              <button key={value} type="button" disabled={Boolean(stage)} className={`${chip} tabular px-1 ${chipOff}`} onClick={() => trade.setAmount(value)}>
                {value}
              </button>
            ))
          : PARTS.map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={Boolean(stage) || !trade.spendable}
                className={`${chip} tabular px-1 ${chipOff}`}
                onClick={() => {
                  if (trade.spendable) trade.setAmount(floorUnits((trade.spendable * BigInt(pct)) / 100n, trade.inputDecimals, trade.inputDecimals));
                }}
              >
                {pct === 100 ? tx("All") : pct + "%"}
              </button>
            ))}
      </div>

      <dl className="mt-4 grid gap-1.5 text-[13px]" aria-live="polite" aria-atomic="true">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="shrink-0 text-mute"><T k="token_TradePanel.youGetAbout" /></dt>
          <dd className="tabular min-w-0 truncate text-right text-[15px] font-semibold text-ink" data-testid="quote-output">
            {trade.quoteLoading ? tx("Checking…") : trade.quoteOut > 0n ? trade.outText(trade.quoteOut) : "-"}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="shrink-0 text-mute"><T k="token_TradePanel.atLeast" /></dt>
          <dd className="tabular min-w-0 truncate text-right text-ink">{trade.minOut > 0n ? trade.outText(trade.minOut) : "-"}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-mute"><T k="token_TradePanel.priceImpact" /></dt>
          <dd className="tabular text-ink">{impact !== null ? (impact / 100).toFixed(2) + "%" : "-"}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-mute"><T k="token_TradePanel.feesIncluded" /></dt>
          <dd className="tabular text-ink">
            {payWithOkb && pairCoinOf(token) ? t("token_TradePanel.twoPoolFee") : t("token_TradePanel.n1PoolFee", { v0: "" })}{token.extraTaxBps > 0 ? t("runtime.andTokenTax", { v0: token.extraTaxBps / 100 }) : ""}
          </dd>
        </div>
      </dl>
      {trade.quoteError ? (
        <p className="mt-2 text-[13px] leading-relaxed text-sell" role="alert" data-testid="quote-error">
          {tx(trade.quoteError)}
        </p>
      ) : null}
      {impact !== null && impact > HIGH_PRICE_IMPACT_BPS ? (
        <p className="mt-2 text-[13px] leading-relaxed text-sell" role="alert" data-testid="price-impact-warning">
          {t(payWithOkb && pairCoinOf(token) ? "token_TradePanel.twoPoolImpact" : "token_TradePanel.thisTradeIsLargeFor", { v0: (impact / 100).toFixed(1) })}
        </p>
      ) : null}

      <details className="group mt-3 text-[13px]">
        <summary className="tap flex cursor-pointer list-none items-center justify-between gap-3 text-mute hover:text-ink sm:min-h-8 [&::-webkit-details-marker]:hidden">
          <span><T k="token_TradePanel.slippage" /></span>
          <span className="tabular text-ink">
            {slippage || "0"}% <span className="ml-1.5 font-sans text-mute underline underline-offset-4"><T k="ArtworkField.change" /></span>
          </span>
        </summary>
        <p className="mt-1 text-xs leading-relaxed text-mute"><T k="token_TradePanel.howMuchWorseThePrice" /></p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t("token_TradePanel.slippage")}>
          {["0.5", "1", "2", "5"].map((value) => (
            <button
              key={value}
              type="button"
              disabled={Boolean(stage)}
              aria-pressed={slippage === value}
              className={`${chip} tabular ${slippage === value ? chipOn : chipOff}`}
              onClick={() => trade.setSlippage(value)}
            >
              {value}%
            </button>
          ))}
          <label className="flex items-center gap-1 text-xs text-mute">
            <span className="sr-only"><T k="token_TradePanel.customSlippagePercent" /></span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              disabled={Boolean(stage)}
              data-testid="custom-slippage-input"
              aria-invalid={slippageInvalid || undefined}
              value={slippage}
              onChange={(event) => trade.setSlippage(event.target.value.replace(",", "."))}
              className={`tap w-16 rounded-lg border px-2 text-right text-xs tabular text-ink sm:min-h-8 ${slippageInvalid ? "border-sell" : "border-white/15"}`}
            />
            %
          </label>
        </div>
      </details>
      {slippageInvalid ? (
        <p className="mt-1 text-[13px] text-sell" role="alert" data-testid="slippage-error">
          {t("token_TradePanel.slippageMustBeBetweenAnd", { v0: MIN_SLIPPAGE_PCT, v1: MAX_SLIPPAGE_PCT })}
        </p>
      ) : slippageBps > 500 ? (
        <p className="mt-1 text-[13px] text-amber-300" data-testid="high-slippage-note">
          {t("token_TradePanel.atYouCouldGetMuch", { v0: slippageBps / 100 })}
        </p>
      ) : null}

      <button
        type="submit"
        data-testid="trade-submit"
        disabled={Boolean(stage) || session.loginPending}
        onPointerEnter={connected ? undefined : session.warmUp}
        onFocus={connected ? undefined : session.warmUp}
        className={`mt-3 min-h-12 w-full rounded-xl px-3 py-2 text-[15px] font-semibold transition-colors disabled:cursor-default disabled:opacity-70 ${buying ? "bg-cta text-cta-ink hover:bg-cta-hover" : "bg-sell text-paper hover:opacity-90"}`}
      >
        {label}
      </button>
      <div id="trade-feedback">
        <TradeFeedbackBanner feedback={trade.feedback} explorer={CHAINS[chainKey].explorer} />
        {!trade.feedback && !connected && session.connectError ? (
          <p className="mt-2.5 text-[13px] leading-relaxed text-sell" role="alert">
            {tx(session.connectError)}
          </p>
        ) : null}
        {stage && trade.slow ? (
          <p className="mt-2 text-[13px] leading-relaxed text-mute">
            {stage === "sent" || stage === "approving" ? t("token_TradePanel.thisIsTakingLongerThan") : t("token_TradePanel.nothingHappensUntilYouAnswer")}{" "}
            <button type="button" className="text-cobalt underline underline-offset-4" onClick={trade.stopWaiting} data-testid="stop-waiting">
              <T k="token_TradePanel.stopWaiting" />
            </button>
          </p>
        ) : null}
      </div>
    </form>
  );
}
