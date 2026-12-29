"use client";

import { useState } from "react";
import { resolveImageUrl } from "@/lib/metadata";
import { Field, inputClass } from "./fields";

/**
 * Artwork, stored as one https:// or ipfs:// address. An uploader can replace what is inside this
 * component: it only has to call onChange with the final address, at any time, and keep the
 * "launch-image" id on something focusable so errors can jump to it.
 */
export function ArtworkField({ value, error, onChange, onBlur }: { value: string; error?: string; onChange: (url: string) => void; onBlur: () => void }) {
  const [failed, setFailed] = useState("");
  const shown = resolveImageUrl(value);
  const broken = Boolean(value) && failed === value;
  return (
    <div className="flex items-start gap-4">
      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.12] bg-paper">
        {shown && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={shown} src={shown} alt="Your artwork" className="h-full w-full object-cover" onError={() => setFailed(value)} />
        ) : (
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="#8B93A7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4" y="4" width="20" height="20" rx="4" />
            <path d="M4.5 19.5 10 14l4.5 4.5L18 15l5.5 5" />
            <path d="M18.5 9.5h.01" strokeWidth="2.5" />
          </svg>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <Field
          id="launch-image"
          label="Artwork URL"
          optional
          error={error}
          hint={broken && !error ? "That address didn't load as an image. Check that it opens on its own in a new tab." : "A direct link to a square image."}
        >
          {(props) => (
            <input
              {...props}
              type="url"
              autoComplete="off"
              placeholder="https://"
              className={inputClass(Boolean(error))}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onBlur={onBlur}
            />
          )}
        </Field>
      </div>
    </div>
  );
}
