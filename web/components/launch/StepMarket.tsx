"use client";

import Link from "@/components/LocaleLink";
import { LAUNCH_FEE_OKB } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { firstBuyShare, formatShare, launchCost, quoteFor } from "@/lib/launchForm";
import { pairCoinUnavailable } from "@/lib/pairCoinStatus";
import { quoteAmountLabel, startingMcLabel } from "@/lib/prices";
import { pairCoinWarning } from "@/lib/quotes";
import { pointForComma } from "@/lib/tradeChecks";
import { ChoiceGroup, Field, inputClass, tileClass } from "./fields";
import { PairPicker } from "./PairPicker";
import type { LaunchFormState } from "./useLaunchForm";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

const QUICK_OKB = ["0.1", "0.5", "1"];
const NO_COINS: ReadonlySet<string> = new Set();

export function StepMarket({
  launch,
  usdPrices,
  pairCoins,
  account,
  okbBalance,
}: {
  launch: LaunchFormState;
  usdPrices: Record<string, number>;
  /** OKPad coins that can be picked as a pair now, or null while that is being checked. */
  pairCoins: ReadonlySet<string> | null;
  account: string | null;
  okbBalance: bigint;
}) {
  const { t } = useLocale();
  const { form, errors, update, check } = launch;
  const quote = quoteFor(form);
  const usd = usdPrices[quote.id] ?? 0;
  const cost = launchCost(form.devBuy, quote, LAUNCH_FEE_OKB);
  const preset = quote.presets.find((item) => item.id === form.preset) ?? quote.presets[0]!;
  const share = cost ? firstBuyShare(cost.buyAmount, preset.amount) : 0;
  const short = account && cost && quote.kind === "okb" && cost.totalOkb > okbBalance;

  return (
    <div className="grid gap-7">
      <div>
        <PairPicker
          value={form.quoteId}
          usdPrices={usdPrices}
          pairCoins={pairCoins ?? NO_COINS}
          // Amounts in one coin mean something else in another, so the buy starts over with the pair.
          onChange={(quoteId) => update({ quoteId, preset: 0, devBuy: "" })}
        />
        {quote.kind === "coin" ? (
          pairCoins && !pairCoins.has(quote.id) ? (
            <p className="mt-3 text-sm leading-relaxed text-sell" role="alert" data-testid="pair-coin-unavailable">
              {pairCoinUnavailable(quote.symbol)}
            </p>
          ) : (
            <p className="mt-3 rounded-lg border border-white/[0.12] px-3.5 py-2.5 text-sm leading-relaxed text-ink" data-testid="pair-coin-warning">
              {pairCoinWarning(quote.symbol)}{" "}
              <span className="text-mute"><T>Your creator fees are paid in {v(quote.symbol)} too.</T></span>
            </p>
          )
        ) : null}
      </div>

      <ChoiceGroup legend={t("Starting market cap")} hint={t("The value of all 1 billion tokens at the opening price. A higher start means each buyer gets fewer tokens.")}>
        <div className="grid grid-cols-3 gap-2">
          {quote.presets.map((item) => {
            const label = startingMcLabel(quote, item.amount, usd);
            const amount = quoteAmountLabel(quote, item.amount);
            return (
              <label key={item.id} data-testid="launch-preset" className={tileClass(form.preset === item.id) + " min-w-0 px-3 py-2.5"}>
                <input type="radio" name="launch-preset" className="sr-only" checked={form.preset === item.id} onChange={() => update({ preset: item.id })} />
                <span className="tabular block text-sm font-medium text-ink">{label}</span>
                {label !== amount ? <span className="mt-0.5 block text-xs text-mute [overflow-wrap:anywhere]">{amount}</span> : null}
              </label>
            );
          })}
        </div>
      </ChoiceGroup>

      <Field
        id="launch-dev-buy"
        label={t("Your first buy")}
        optional
        error={errors.devBuy}
        aside={account && quote.kind === "okb" ? t`You have ${formatOkb(okbBalance)} OKB` : null}
        hint={
          short ? (
            t("That plus the launch fee is more OKB than this wallet holds.")
          ) : share > 0 ? (
            <>
              <T>Gets you {v(formatShare(share))} of the supply. It happens inside the launch, before anyone else can buy.</T>
            </>
          ) : quote.kind === "coin" ? (
            <>
              <T>Paid in {v(quote.symbol)} from your wallet. Don&apos;t have any?{" "}
              <Link className="text-cobalt hover:underline" href={`/token/${quote.address}`} target="_blank">
                Get {v(quote.symbol)} first
              </Link>
              . Leave it blank to skip.</T>
            </>
          ) : (
            t("Buy some of your own token inside the launch, before anyone else can. Leave it blank to skip.")
          )
        }
      >
        {(props) => (
          <div>
            <div className="relative">
              <input
                {...props}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                className={inputClass(Boolean(errors.devBuy)) + " pr-20"}
                value={form.devBuy}
                onChange={(event) => update({ devBuy: event.target.value })}
                onBlur={() => {
                  update({ devBuy: pointForComma(form.devBuy) });
                  check("devBuy");
                }}
              />
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-mute">
                {quote.symbol}
              </span>
            </div>
            {quote.kind === "okb" ? (
              <div className="mt-2 flex gap-2">
                {QUICK_OKB.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={form.devBuy === value}
                    onClick={() => update({ devBuy: form.devBuy === value ? "" : value })}
                    className={
                      "rounded-lg border px-3 py-1.5 text-sm transition-colors " +
                      (form.devBuy === value ? "border-emerald text-ink" : "border-white/[0.12] text-mute hover:border-white/25 hover:text-ink")
                    }
                  >
                    {value} OKB
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Field>
    </div>
  );
}
