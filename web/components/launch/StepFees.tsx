"use client";

import { VanitySaltMiner } from "@/components/VanitySaltMiner";
import type { ChainKey } from "@/lib/chains";
import { holderDividendFactoryReady } from "@/lib/config";
import type { FeeTarget } from "@/lib/launchForm";
import { TAX_PRESETS } from "@/lib/quotes";
import { ChoiceGroup, Field, inputClass, tileClass } from "./fields";
import { LinkFields } from "./LinkFields";
import type { LaunchFormState } from "./useLaunchForm";
import { T, Tx } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const TARGETS: { id: FeeTarget; title: string; text: string }[] = [
  { id: "self", title: en.launch_StepFees.myWallet, text: en.launch_StepFees.feesBuildUpForThe },
  { id: "other", title: en.launch_StepFees.anotherWallet, text: en.launch_StepFees.aTeamTreasuryOrFriend },
  { id: "holders", title: en.launch_StepFees.tokenHolders, text: en.launch_StepFees.everyoneHoldingTheTokenGets },
];

export function StepFees({
  launch,
  chainKey,
  account,
  customSalt,
  onCustomSalt,
  customSaltCleared,
}: {
  launch: LaunchFormState;
  chainKey: ChainKey;
  account: `0x${string}` | null;
  customSalt: `0x${string}` | "";
  onCustomSalt: (salt: `0x${string}` | "") => void;
  customSaltCleared: boolean;
}) {
  const { t, tx } = useLocale();
  const { form, errors, update, check } = launch;
  const targets = holderDividendFactoryReady() ? TARGETS : TARGETS.filter((item) => item.id !== "holders");

  return (
    <div className="grid gap-7">
      <ChoiceGroup legend={tx(en.launch_StepFees.whoEarnsTheCreatorFees)} hint={tx("You can't change who earns these fees after launch.")}>
        <div className="grid gap-2">
          {targets.map((item) => (
            <label key={item.id} className={tileClass(form.feeTarget === item.id) + " px-3.5 py-3"}>
              <input type="radio" name="launch-fee-target" className="sr-only" checked={form.feeTarget === item.id} onChange={() => update({ feeTarget: item.id })} />
              <span className="block text-sm font-medium text-ink">{tx(item.title)}</span>
              <span className="mt-0.5 block text-sm leading-snug text-mute">{tx(item.text)}</span>
            </label>
          ))}
        </div>
        {form.feeTarget === "other" ? (
          <div className="mt-3">
            <Field id="launch-fee-recipient" label={tx(en.launch_StepFees.walletAddress)} error={errors.feeRecipient} hint={tx(en.launch_StepFees.anXLayerWalletYou)}>
              {(props) => (
                <input
                  {...props}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x..."
                  className={inputClass(Boolean(errors.feeRecipient)) + " font-mono"}
                  value={form.feeRecipient}
                  onChange={(event) => update({ feeRecipient: event.target.value.trim() })}
                  onBlur={() => {
                    if (form.feeRecipient) check("feeRecipient");
                  }}
                />
              )}
            </Field>
          </div>
        ) : null}
      </ChoiceGroup>

      <ChoiceGroup
        legend={tx(en.launch_StepFees.extraTaxOnTrades)}
        hint={
          <><Tx text="Optional extra tax, fixed at launch." />{" "}<span data-testid="tax-scope-note"><Tx text="Tax only applies to trades made through OKPad. Direct Uniswap trades skip it." /></span></>
        }
      >
        <div className="grid grid-cols-6 gap-1.5">
          {TAX_PRESETS.map((item) => (
            <label key={item.bps} className={tileClass(form.taxBps === item.bps) + " tabular py-2.5 text-center text-sm text-ink"}>
              <input type="radio" name="launch-tax" aria-label={t("runtime.taxNamed", { v0: tx(item.label) })} className="sr-only" checked={form.taxBps === item.bps} onChange={() => update({ taxBps: item.bps })} />
              {tx(item.label)}
            </label>
          ))}
        </div>
      </ChoiceGroup>

      <ChoiceGroup legend={tx(en.launch_StepFees.links)} hint={tx(en.launch_StepFees.allOptionalButTheyCan)}>
        <LinkFields values={form} errors={errors} onChange={update} onBlur={check} />
      </ChoiceGroup>

      <div>
        <VanitySaltMiner chainKey={chainKey} creator={account} tokenName={form.name} tokenSymbol={form.symbol} currentSalt={customSalt} onSaltMined={onCustomSalt} />
        {customSaltCleared ? (
          <p role="status" className="mt-2 text-sm text-mute"><T k="launch_StepFees.theNameTickerOrWallet" /></p>
        ) : null}
      </div>
    </div>
  );
}
