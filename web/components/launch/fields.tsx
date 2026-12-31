"use client";

import type { ReactNode } from "react";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export const inputClass = (invalid: boolean) =>
  "w-full min-w-0 rounded-lg border px-3 py-2.5 text-base text-ink outline-none sm:text-sm " +
  (invalid ? "border-sell focus:border-sell" : "border-white/[0.12] focus:border-emerald/60");

export const quietButton =
  "rounded-lg border border-white/[0.12] px-3 py-2 text-sm text-ink transition-colors hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-50";

export const linkButton = "text-sm text-mute underline decoration-white/25 underline-offset-4 transition-colors hover:text-ink";

/** Ring for a tile whose real control is a visually hidden radio inside it. */
export const tileClass = (selected: boolean) =>
  "relative cursor-pointer rounded-lg border transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-emerald " +
  (selected ? "border-emerald bg-emerald/[0.07]" : "border-white/[0.12] hover:border-white/25");

/** Label, control, help text and error, wired together for screen readers. */
export function Field({
  id,
  label,
  optional = false,
  hint,
  aside,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  /** Small text on the right of the label, for example a character count. */
  aside?: ReactNode;
  error?: string;
  children: (props: { id: string; "aria-invalid": true | undefined; "aria-describedby": string | undefined }) => ReactNode;
}) {
  const { tx } = useLocale();
  const described = [error ? id + "-error" : "", hint ? id + "-hint" : ""].filter(Boolean).join(" ");
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {tx(label)}
          {optional ? <span className="font-normal text-mute"><T k="ArtworkField.optional" /></span> : null}
        </label>
        {aside ? <span className="text-xs text-mute">{typeof aside === "string" ? tx(aside) : aside}</span> : null}
      </div>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": described || undefined })}
      {error ? (
        <p id={id + "-error"} className="mt-1.5 text-sm text-sell">
          {tx(error)}
        </p>
      ) : null}
      {hint ? (
        <p id={id + "-hint"} className="mt-1.5 text-sm leading-snug text-mute">
          {typeof hint === "string" ? tx(hint) : hint}
        </p>
      ) : null}
    </div>
  );
}

/** A titled group of related choices. */
export function ChoiceGroup({ legend, hint, children }: { legend: string; hint?: ReactNode; children: ReactNode }) {
  const { tx } = useLocale();
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-ink">{tx(legend)}</legend>
      {hint ? <p className="mt-1 text-sm leading-snug text-mute">{typeof hint === "string" ? tx(hint) : hint}</p> : null}
      <div className="mt-2.5">{children}</div>
    </fieldset>
  );
}
