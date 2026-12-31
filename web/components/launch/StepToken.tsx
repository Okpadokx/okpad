"use client";

import { LaunchCopycatWarning } from "@/components/CopycatWarning";
import { ArtworkField } from "@/components/ArtworkField";
import { Field, inputClass } from "./fields";
import type { LaunchFormState } from "./useLaunchForm";
import { useLocale } from "@/components/LocaleProvider";

export function StepToken({ launch }: { launch: LaunchFormState }) {
  const { t } = useLocale();
  const { form, errors, update, check } = launch;
  return (
    <div className="grid gap-5">
      <ArtworkField value={form.image} error={errors.image} onChange={(image) => update({ image })} onBusyChange={launch.setImageUploading} />
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_10rem] sm:gap-3">
        <Field id="launch-name" label={t("Name")} error={errors.name}>
          {(props) => (
            <input {...props} autoComplete="off" placeholder={t("Night Market")} className={inputClass(Boolean(errors.name))} value={form.name} onChange={(event) => update({ name: event.target.value })} />
          )}
        </Field>
        <Field id="launch-symbol" label={t("Ticker")} error={errors.symbol}>
          {(props) => (
            <input
              {...props}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="NIGHT"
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
      <Field id="launch-description" label={t("Description")} optional error={errors.description} aside={form.description ? <span className="tabular">{form.description.trim().length} / 500</span> : null}>
        {(props) => (
          <textarea
            {...props}
            rows={4}
            placeholder={t("What is it, and why should someone care?")}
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
