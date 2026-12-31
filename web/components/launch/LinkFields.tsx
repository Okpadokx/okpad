"use client";

import type { LaunchFieldErrors } from "@/lib/formErrors";
import { Field, inputClass } from "./fields";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const LINKS = [
  { field: "twitter", label: en.launch_LinkFields.xLink, placeholder: en.launch_LinkFields.yournameOrXComYourname },
  { field: "telegram", label: en.profile_ProfileEditor.telegram, placeholder: en.launch_LinkFields.yournameOrTMeYourname },
  { field: "website", label: en.launch_LinkFields.website, placeholder: "example.com" },
] as const;

type LinkName = (typeof LINKS)[number]["field"];

/** X, Telegram and website. The rules live in validateLaunchForm; onBlur is the place to tidy a value before it is checked. */
export function LinkFields({
  values,
  errors,
  onChange,
  onBlur,
}: {
  values: Record<LinkName, string>;
  errors: LaunchFieldErrors;
  onChange: (patch: Partial<Record<LinkName, string>>) => void;
  onBlur: (field: LinkName) => void;
}) {
  const { tx } = useLocale();
  return (
    <div className="grid gap-4">
      {LINKS.map(({ field, label, placeholder }) => (
        <Field key={field} id={"launch-" + field} label={tx(label)} error={errors[field]}>
          {(props) => (
            <input
              {...props}
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="off"
              placeholder={tx(placeholder)}
              className={inputClass(Boolean(errors[field]))}
              value={values[field]}
              onChange={(event) => onChange({ [field]: event.target.value })}
              onBlur={() => onBlur(field)}
            />
          )}
        </Field>
      ))}
    </div>
  );
}
