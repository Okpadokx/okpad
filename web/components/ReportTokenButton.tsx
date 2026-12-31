"use client";

import { useEffect, useState } from "react";
import { useWalletSession } from "@/components/WalletSession";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

const REASONS: { id: string; label: string }[] = [
  { id: "scam", label: "Scam or rug" },
  { id: "impersonation", label: "Copies another token or brand" },
  { id: "offensive", label: "Offensive name or artwork" },
  { id: "spam", label: "Spam" },
  { id: "other", label: "Other" },
];

/** Report button for a token page. Reports are saved server-side for the OKPad owner to review. */
export function ReportTokenButton({ tokenAddress }: { tokenAddress: string }) {
  const { t } = useLocale();
  const wallet = useWalletSession();
  const [storageConfigured, setStorageConfigured] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/reports", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { storageConfigured: false }))
      .then((data: { storageConfigured?: boolean }) => {
        if (active) setStorageConfigured(Boolean(data?.storageConfigured));
      })
      .catch(() => {
        if (active) setStorageConfigured(false);
      });
  return () => {
      active = false;
    };
  }, []);
  const [reason, setReason] = useState("scam");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenAddress, reason, details, reporter: wallet.account ?? undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage({ tone: "error", text: data.error || "Could not send the report." });
        return;
      }
      setMessage({ tone: "ok", text: "Thanks. Your report was saved for review." });
      setDetails("");
    } catch {
      setMessage({ tone: "error", text: "Could not send the report. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  // Never show a broken Report button when durable report storage is not configured.
  if (storageConfigured !== true) return null;

  return (
    <>
      <button
        type="button"
        data-testid="report-token-button"
        className="rounded border border-line px-2 py-0.5 text-xs text-mute hover:text-ink"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <T>Report</T>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={t("Report this token")}
          data-testid="report-token-form"
          className="mt-2 w-full rounded-lg border border-white/[0.08] p-3 text-sm"
        >
          <p className="font-medium text-ink"><T>Report this token</T></p>
          <label className="mt-2 block text-xs text-mute">
            <T>Reason</T>
            <select
              className="mt-1 w-full rounded-lg border border-line bg-transparent px-2 py-1.5 text-sm text-ink"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              {REASONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-2 block text-xs text-mute">
            <T>Details (optional)</T>
            <textarea
              className="mt-1 w-full rounded-lg border border-line bg-transparent px-2 py-1.5 text-sm text-ink"
              rows={3}
              maxLength={500}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </label>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit()}
              className="rounded-lg border border-line px-3 py-1.5 text-xs text-ink hover:border-white/20 disabled:opacity-50"
            >
              {busy ? t("Sending…") : t("Send report")}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-xs text-mute hover:text-ink">
              <T>Close</T>
            </button>
          </div>
          {message ? (
            <p className={"mt-2 text-xs " + (message.tone === "ok" ? "text-ink" : "text-sell")} role="status" data-testid="report-token-message">
              {message.text}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
