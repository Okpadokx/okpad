"use client";

import { useEffect, useState } from "react";
import { useWalletSession } from "@/components/WalletSession";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const REASONS: { id: string; label: string }[] = [
  { id: "scam", label: en.ReportTokenButton.scamOrRug },
  { id: "impersonation", label: en.ReportTokenButton.copiesAnotherTokenOrBrand },
  { id: "offensive", label: en.ReportTokenButton.offensiveNameOrArtwork },
  { id: "spam", label: en.ReportTokenButton.spam },
  { id: "other", label: en.ReportTokenButton.other },
];

/** Report button for a token page. Reports are saved server-side for the OKPad owner to review. */
export function ReportTokenButton({ tokenAddress }: { tokenAddress: string }) {
  const { tx } = useLocale();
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
        method: en.ArtworkField.post,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenAddress, reason, details, reporter: wallet.account ?? undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage({ tone: "error", text: data.error || tx(en.ReportTokenButton.couldNotSendTheReport) });
        return;
      }
      setMessage({ tone: "ok", text: en.ReportTokenButton.thanksYourReportWasSaved });
      setDetails("");
    } catch {
      setMessage({ tone: "error", text: en.ReportTokenButton.couldNotSendTheReport2 });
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
      ><T k="ReportTokenButton.report" /></button>
      {open ? (
        <div
          role="dialog"
          aria-label={tx(en.ReportTokenButton.reportThisToken)}
          data-testid="report-token-form"
          className="mt-2 w-full rounded-lg border border-white/[0.08] p-3 text-sm"
        >
          <p className="font-medium text-ink"><T k="ReportTokenButton.reportThisToken" /></p>
          <label className="mt-2 block text-xs text-mute">
            
            <T k="ReportTokenButton.reason" />
            <select
              className="mt-1 w-full rounded-lg border border-line bg-transparent px-2 py-1.5 text-sm text-ink"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              {REASONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {tx(r.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-2 block text-xs text-mute">
            
            <T k="ReportTokenButton.detailsOptional" />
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
              {busy ? tx(en.ReportTokenButton.sending) : tx(en.ReportTokenButton.sendReport)}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-xs text-mute hover:text-ink"><T k="CommandJump.close" /></button>
          </div>
          {message ? (
            <p className={"mt-2 text-xs " + (message.tone === "ok" ? "text-ink" : "text-sell")} role="status" data-testid="report-token-message">
              {tx(message.text)}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
