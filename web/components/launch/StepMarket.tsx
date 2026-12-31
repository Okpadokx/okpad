"use client";

import { LAUNCH_FEE_OKB } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { firstBuyShare, formatShare, launchCost, quoteFor } from "@/lib/launchForm";
import { quoteAmountLabel, startingMcLabel } from "@/lib/prices";
import { pointForComma } from "@/lib/tradeChecks";
import { ChoiceGroup, Field, inputClass, tileClass } from "./fields";
import { PairPicker } from "./PairPicker";
import type { LaunchFormState } from "./useLaunchForm";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const QUICK_OKB = ["0.1", "0.5", "1"];

export function StepMarket({
  launch,
  usdPrices,
  account,
  okbBalance,
}: {
  launch: LaunchFormState;
  usdPrices: Record<string, number>;
  account: string | null;
  okbBalance: bigint;
}) {
  const { tx } = useLocale();
  const { form, errors, update, check } = launch;
  const quote = quoteFor(form);
  const usd = usdPrices[quote.id] ?? 0;
  const cost = launchCost(form.devBuy, quote, LAUNCH_FEE_OKB);
  const preset = quote.presets.find((item) => item.id === form.preset) ?? quote.presets[0]!;
  const share = cost ? firstBuyShare(cost.buyAmount, preset.amount) : 0;
  const short = account && cost && quote.kind === "okb" && cost.totalOkb > okbBalance;

  return (
    <div className="grid gap-7">
      <PairPicker
        value={form.quoteId}
        usdPrices={usdPrices}
        // Amounts in one coin mean something else in another, so the buy starts over with the pair.
        onChange={(quoteId) => update({ quoteId, preset: 0, devBuy: "" })}
      />

      <ChoiceGroup legend={tx(en.launch_StepMarket.startingMarketCap)} hint={tx(en.launch_StepMarket.theValueOfAll1)}>
        <div className="grid grid-cols-3 gap-2">
          {quote.presets.map((item) => {
            const label = startingMcLabel(quote, item.amount, usd);
            const amount = quoteAmountLabel(quote, item.amount);
            return (
              <label key={item.id} data-testid="launch-preset" className={tileClass(form.preset === item.id) + " min-w-0 px-3 py-2.5"}>
                <input type="radio" name="launch-preset" className="sr-only" checked={form.preset === item.id} onChange={() => update({ preset: item.id })} />
                <span className="tabular block text-sm font-medium text-ink">{tx(label)}</span>
                {label !== amount ? <span className="mt-0.5 block text-xs text-mute [overflow-wrap:anywhere]">{amount}</span> : null}
              </label>
            );
          })}
        </div>
      </ChoiceGroup>

      <Field
        id="launch-dev-buy"
        label={tx(en.docs_page.yourFirstBuy)}
        optional
        error={errors.devBuy}
        aside={account && quote.kind === "okb" ? "You have " + formatOkb(okbBalance) + " OKB" : null}
        hint={
          short ? (
            tx(en.launch_StepMarket.thatPlusTheLaunchFee)
          ) : share > 0 ? (
            <><T k="launch_StepMarket.getsYouOfTheSupply" vars={{ v0: formatShare(share) }} /></>
          ) : (
            tx(en.launch_StepMarket.buySomeOfYourOwn)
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
                  ><T k="WalletControls.okb2" vars={{ v0: value }} /></button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Field>
    </div>
  );
}
