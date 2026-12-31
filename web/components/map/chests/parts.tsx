"use client";

import { useState } from "react";
import { TradeFeedbackBanner } from "@/components/TradeFeedbackBanner";
import type { useChestAction } from "@/components/map/chests/useChestAction";
import { CHAINS } from "@/lib/chains";
import { floorUnits } from "@/lib/tradeChecks";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export const textLink = "tap inline-flex items-center text-[13px] text-mute underline underline-offset-4 hover:text-ink disabled:opacity-60 sm:min-h-8";
export const mainButton = "mt-4 min-h-12 w-full rounded-lg bg-cta px-3 py-2 text-[15px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-default disabled:opacity-70";
const box = "rounded-lg border bg-card focus-within:border-white/50 ";

export function PanelHead({ title, children, onClose }: { title: string; children?: React.ReactNode; onClose: () => void }) {
  const { t } = useLocale();
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold leading-tight">{title}</h2>
        {children ? <div className="mt-0.5 text-[13px] leading-snug text-mute">{children}</div> : null}
      </div>
      <button type="button" onClick={onClose} aria-label={t("Close")} className="-mr-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded text-xl text-mute hover:text-ink">
        ×
      </button>
    </div>
  );
}

export function Field({ id, label, unit, aside, problem, note, value, onChange, disabled = false, placeholder }: {
  id: string; label: string; unit?: string; aside?: string | null; problem?: string | null; note?: string; value: string; onChange: (value: string) => void; disabled?: boolean; placeholder?: string;
}) {
  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-3 text-[13px] text-mute">
        <label htmlFor={id}>{label}</label>
        {aside ? <span className="tabular">{aside}</span> : null}
      </div>
      <div className={`mt-1 flex items-center ${box}${problem ? "border-sell" : "border-white/15"}`}>
        <input
          id={id}
          inputMode={unit ? "decimal" : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(problem) || undefined}
          aria-describedby={problem || note ? `${id}-note` : undefined}
          readOnly={disabled}
          placeholder={placeholder}
          className="tabular h-11 min-w-0 flex-1 rounded-lg border-0 bg-transparent px-3 text-base"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {unit ? <span className="pr-3 text-sm text-mute">{unit}</span> : null}
      </div>
      {problem || note ? (
        <p id={`${id}-note`} className={`mt-1.5 text-[13px] leading-relaxed ${problem ? "text-sell" : "text-mute"}`}>
          {problem || note}
        </p>
      ) : null}
    </div>
  );
}

/** For keys and orders. Spell checking stays off, because some browsers send checked text to a server. */
export function LongField({ id, label, problem, value, onChange, readOnly = false, rows = 3, placeholder }: { id: string; label: string; problem?: string | null; value: string; onChange?: (value: string) => void; readOnly?: boolean; rows?: number; placeholder?: string }) {
  return (
    <div className="mt-3">
      <label htmlFor={id} className="text-[13px] text-mute">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        readOnly={readOnly}
        placeholder={placeholder}
        aria-invalid={Boolean(problem) || undefined}
        aria-describedby={problem ? `${id}-note` : undefined}
        className={`mt-1 block w-full resize-none break-all px-3 py-2 font-mono text-[13px] leading-relaxed ${box}${problem ? "border-sell" : "border-white/15"}`}
        value={value}
        onFocus={readOnly ? (event) => event.target.select() : undefined}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      />
      {problem ? (
        <p id={`${id}-note`} className="mt-1.5 text-[13px] leading-relaxed text-sell" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function Row({ term, strong = false, children }: { term: string; strong?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 truncate text-mute">{term}</dt>
      <dd className={`tabular shrink-0 text-right text-ink ${strong ? "text-[15px] font-semibold" : ""}`}>{children}</dd>
    </div>
  );
}

export function Tick({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="mt-3 flex items-start gap-2.5 text-[13px] leading-relaxed text-ink">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Copies text and says so for a moment. Says when the browser refused. */
export function CopyButton({ text, children }: { text: () => string; children: string }) {
  const [said, setSaid] = useState("");
  return (
    <button
      type="button"
      className={textLink}
      onClick={() => {
        const say = (word: string) => {
          setSaid(word);
          setTimeout(() => setSaid(""), 2_000);
        };
        Promise.resolve()
          .then(() => navigator.clipboard.writeText(text()))
          .then(() => say("Copied"), () => say("Copy it by hand"));
      }}
    >
      <span aria-live="polite">{said || children}</span>
    </button>
  );
}

export function saveFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const youHave = (okb: bigint | null) => (okb === null ? null : `You have ${floorUnits(okb, 18, 4)} OKB`);

/** The button, what happened, and the way out when a wallet does not answer. */
export function Send({ action, idle, testId }: { action: ReturnType<typeof useChestAction>; idle: string; testId: string }) {
  const { t } = useLocale();
  return (
    <>
      <button type="submit" data-testid={testId} disabled={action.disabled} onPointerEnter={action.connected ? undefined : action.session.warmUp} onFocus={action.connected ? undefined : action.session.warmUp} className={mainButton}>
        {action.label(idle)}
      </button>
      <TradeFeedbackBanner feedback={action.feedback} explorer={CHAINS.mainnet.explorer} />
      {!action.feedback && !action.connected && action.session.connectError ? (
        <p className="mt-2.5 text-[13px] text-sell" role="alert">
          {action.session.connectError}
        </p>
      ) : null}
      {action.stage && action.slow ? (
        <p className="mt-2 text-[13px] leading-relaxed text-mute">
          {action.stage === "sent" ? t("This is taking longer than usual.") : t("Nothing happens until you answer in your wallet. Can't see the request? Open the wallet app or extension.")}{" "}
          <button type="button" className="text-ink underline underline-offset-4" onClick={action.stopWaiting}>
            <T>Stop waiting</T>
          </button>
        </p>
      ) : null}
    </>
  );
}
