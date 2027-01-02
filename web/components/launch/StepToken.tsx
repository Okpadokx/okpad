"use client";

import { LaunchCopycatWarning } from "@/components/CopycatWarning";
import { ArtworkField } from "@/components/ArtworkField";
import { Field, inputClass } from "./fields";
import type { LaunchFormState } from "./useLaunchForm";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function StepToken({ launch }: { launch: LaunchFormState }) {
  const { tx } = useLocale();
  const { form, errors, update, check } = launch;
  return (
    <div className="grid gap-5">
      <ArtworkField value={form.image} error={errors.image} onChange={(image) => update({ image })} onBusyChange={launch.setImageUploading} />
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_10rem] sm:gap-3">
        <Field id="launch-name" label={tx(en.profile_ProfileEditor.name)} error={errors.name}>
          {(props) => (
            <input {...props} autoComplete="off" placeholder={tx(en.launch_StepToken.nightMarket)} className={inputClass(Boolean(errors.name))} value={form.name} onChange={(event) => update({ name: event.target.value })} />
          )}
        </Field>
        <Field id="launch-symbol" label={tx(en.launch_StepReview.ticker)} error={errors.symbol}>
          {(props) => (
            <input
              {...props}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder={tx(en.launch_StepToken.night)}
              className={inputClass(Boolean(errors.symbol))}
              value={form.symbol}
              onChange={(event) => update({ symbol: event.target.value })}
            />
          )}
        </Field>
      </div>
      <div className="empty:hidden">
        <LaunchCopycatWarning name={form.name} symbol={form.symbol} image={form.image} />
      </div>
      <Field id="launch-description" label={tx(en.launch_StepReview.description)} optional error={errors.description} aside={form.description ? <span className="tabular">{form.description.trim().length} / 500</span> : null}>
        {(props) => (
          <textarea
            {...props}
            rows={4}
            placeholder={tx(en.launch_StepToken.whatIsItAndWhy)}
            className={inputClass(Boolean(errors.description)) + " block resize-y"}
            value={form.description}
            onChange={(event) => update({ description: event.target.value })}
            onBlur={() => check("description")}
          />
        )}
      </Field>
    </div>
  );
}
