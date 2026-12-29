"use client";

export type ActionNote = { tone: "info" | "success" | "error"; message: string } | null;

/** Short message shown directly under the button that caused it. Flat text, no badges or dots. */
export function ActionFeedback({ note, testId = "action-feedback" }: { note: ActionNote; testId?: string }) {
  if (!note) return null;
  const tone = note.tone === "error" ? "text-sell" : note.tone === "success" ? "text-emerald" : "text-mute";
  return (
    <p
      data-testid={testId}
      role={note.tone === "error" ? "alert" : "status"}
      aria-live="polite"
      className={"mt-2 text-sm leading-snug " + tone}
    >
      {note.message}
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
