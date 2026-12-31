"use client";
import { useLocale } from "@/components/LocaleProvider";

export type ActionNote = { tone: "info" | "success" | "error"; message: string; /** Second line: what the wallet is about to be asked. */ detail?: string } | null;

/** Short message shown directly under the button that caused it. Flat text, no badges or dots. */
export function ActionFeedback({ note, testId = "action-feedback" }: { note: ActionNote; testId?: string }) {
  const { tx } = useLocale();
  if (!note) return null;
  const tone = note.tone === "error" ? "text-sell" : note.tone === "success" ? "text-emerald" : "text-mute";
  return (
    <p
      data-testid={testId}
      role={note.tone === "error" ? "alert" : "status"}
      aria-live="polite"
      className={"mt-2 text-sm leading-snug " + tone}
    >
      {tx(note.message)}
      {note.detail ? (
        <span className="mt-1 block text-[13px] text-ink" data-testid="signing-summary">
          {tx(note.detail)}
        </span>
      ) : null}
    </p>
  );
}

/** Scrolls the first invalid field into view and focuses it. */
export function revealField(el: HTMLElement | null | undefined) {
  if (!el) return;
  try {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch {
    /* older browsers */
  }
  try {
    el.focus({ preventScroll: true });
  } catch {
    /* not focusable */
  }
}
