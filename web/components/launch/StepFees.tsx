"use client";

import { VanitySaltMiner } from "@/components/VanitySaltMiner";
import type { ChainKey } from "@/lib/chains";
import { COIN_BURNER_ENABLED } from "@/lib/coinBurner";
import { holderDividendFactoryReady } from "@/lib/config";
import type { FeeTarget } from "@/lib/launchForm";
import { TAX_PRESETS } from "@/lib/quotes";
import { ChoiceGroup, Field, inputClass, tileClass } from "./fields";
import { LinkFields } from "./LinkFields";
import type { LaunchFormState } from "./useLaunchForm";

const TARGETS: { id: FeeTarget; title: string; text: string }[] = [
  { id: "self", title: "My wallet", text: "" },
  { id: "other", title: "Another wallet", text: "" },
  { id: "holders", title: "Token holders", text: "" },
  { id: "burn", title: "Buy back and burn", text: "Fees buy this token from its own pool and burn it. Nobody can take them out, including you." },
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
  const { form, errors, update, check } = launch;
  const targets = TARGETS.filter((item) => (item.id !== "holders" || holderDividendFactoryReady()) && (item.id !== "burn" || COIN_BURNER_ENABLED));

  return (
    <div className="grid gap-7">
      <ChoiceGroup legend="Who earns the creator fees?">
        <div className="grid gap-2">
          {targets.map((item) => (
            <label key={item.id} className={tileClass(form.feeTarget === item.id) + " px-3.5 py-3"}>
              <input type="radio" name="launch-fee-target" className="sr-only" checked={form.feeTarget === item.id} onChange={() => update({ feeTarget: item.id })} />
              <span className="block text-sm font-medium text-ink">{item.title}</span>
              {item.text ? <span className="mt-0.5 block text-sm leading-snug text-mute">{item.text}</span> : null}
            </label>
          ))}
        </div>
        {form.feeTarget === "other" ? (
          <div className="mt-3">
            <Field id="launch-fee-recipient" label="Wallet address" error={errors.feeRecipient} hint="An X Layer wallet you know can claim. Exchange deposit addresses can't.">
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
        legend="Extra tax on trades"
      >
        <div className="grid grid-cols-6 gap-1.5">
          {TAX_PRESETS.map((item) => (
            <label key={item.bps} className={tileClass(form.taxBps === item.bps) + " tabular py-2.5 text-center text-sm text-ink"}>
              <input type="radio" name="launch-tax" aria-label={"Tax " + item.label} className="sr-only" checked={form.taxBps === item.bps} onChange={() => update({ taxBps: item.bps })} />
              {item.label}
            </label>
          ))}
        </div>
      </ChoiceGroup>

      <ChoiceGroup legend="Links">
        <LinkFields values={form} errors={errors} onChange={update} onBlur={check} />
      </ChoiceGroup>

      <div>
        <VanitySaltMiner chainKey={chainKey} creator={account} tokenName={form.name} tokenSymbol={form.symbol} currentSalt={customSalt} onSaltMined={onCustomSalt} />
        {customSaltCleared ? (
          <p role="status" className="mt-2 text-sm text-mute">
            The name, ticker or wallet changed, so your custom address no longer applies. Find a new one if you still want it.
          </p>
        ) : null}
      </div>
    </div>
  );
}
