"use client";

import type { LaunchFieldErrors } from "@/lib/formErrors";
import { Field, inputClass } from "./fields";

const LINKS = [
  { field: "twitter", label: "X link", placeholder: "@yourname or x.com/yourname" },
  { field: "telegram", label: "Telegram", placeholder: "@yourname or t.me/yourname" },
  { field: "website", label: "Website", placeholder: "example.com" },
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
  return (
    <div className="grid gap-4">
      {LINKS.map(({ field, label, placeholder }) => (
        <Field key={field} id={"launch-" + field} label={label} error={errors[field]}>
          {(props) => (
            <input
              {...props}
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="off"
              placeholder={placeholder}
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
