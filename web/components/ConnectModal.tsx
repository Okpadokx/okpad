"use client";

import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useWalletSession } from "@/components/WalletSession";
import { WALLET_OPTIONS, matchWalletId, type DetectedProvider, type WalletId } from "@/lib/wallet";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** Wallet picker for sites that run without Privy. */
export default function ConnectModal({ onClose }: { onClose: () => void }) {
  const { t } = useLocale();
  const wallet = useWalletSession();
  const pageUrl = typeof window === "undefined" ? "https://okpad.family" : window.location.origin + window.location.pathname;
  const detectedById = useMemo(() => {
    const map = new Map<WalletId, DetectedProvider>();
    for (const row of wallet.detected) {
      const id = matchWalletId(row);
      if (id && !map.has(id)) map.set(id, row);
    }
    return map;
  }, [wallet.detected]);
  const extra = wallet.detected.filter((row) => !matchWalletId(row));
  const panel = useRef<HTMLDivElement | null>(null);

  // Both change with every wallet update. Running this again then would wipe the error it should show.
  const latest = useRef({ clear: wallet.clearConnectError, close: onClose });
  latest.current = { clear: wallet.clearConnectError, close: onClose };
  useEffect(() => {
    latest.current.clear();
    const opener = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") latest.current.close();
      if (event.key !== "Tab" || !panel.current) return;
      // Keep Tab inside the window while it covers the page.
      const stops = [...panel.current.querySelectorAll<HTMLElement>("button, a[href]")];
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (event.shiftKey && (at === first || at === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && at === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  async function connectDetected(provider: DetectedProvider["provider"]) {
    wallet.clearConnectError();
    try {
      await wallet.connect(provider);
      onClose();
    } catch {
      /* error is shown inside this modal */
    }
  }

  // Rendered into document.body: the sticky header uses backdrop-filter, which makes it the
  // containing block for position:fixed descendants and would shrink this overlay to the header.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={t("Connect Wallet")}
      onClick={onClose}
    >
      <div
        ref={panel}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-card p-4 outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold"><T>Connect Wallet</T></h2>
            <p className="mt-1 text-sm text-mute"><T>Pick the wallet you want to use on X Layer.</T></p>
          </div>
          <button className="min-h-10 rounded-lg border border-line px-3 text-xs text-mute hover:text-ink" onClick={onClose}>
            <T>Close</T>
          </button>
        </div>
        {wallet.connectError ? (
          <p className="mt-3 rounded border border-sell/40 bg-raised px-3 py-2 text-sm text-sell" role="alert">
            {wallet.connectError}
          </p>
        ) : null}
        <div className="mt-3 grid gap-2">
          {WALLET_OPTIONS.map((option) => {
            const detected = detectedById.get(option.id);
            return (
              <div key={option.id} className={`rounded-xl border px-3 py-2.5 ${detected ? "border-white/25" : "border-line"}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <WalletIcon id={option.id} />
                    <div>
                      <div className="text-sm font-medium">{option.name}</div>
                      
                    </div>
                  </div>
                  {detected ? <span className="text-xs text-mute"><T>Installed</T></span> : null}
                </div>
                {detected ? (
                  <button className="mt-2 min-h-10 w-full rounded-lg bg-ink px-3 text-sm font-medium text-paper" onClick={() => connectDetected(detected.provider)}>
                    <T>Connect {v(option.name)}</T>
                  </button>
                ) : option.id === "rabby" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-xs hover:border-white/25" href={option.installUrl} target="_blank" rel="noopener noreferrer">
                      <T>Install Rabby</T>
                    </a>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-xs hover:border-white/25" href={option.deepLink(pageUrl)}>
                      <T>Open {v(option.name)}</T>
                    </a>
                    <a className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-xs hover:border-white/25" href={option.installUrl} target="_blank" rel="noopener noreferrer">
                      <T>Install {v(option.name)}</T>
                    </a>
                  </div>
                )}
              </div>
            );
          })}
          {extra.map((row) => (
            <div key={row.uuid} className="rounded-xl border border-line px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                  {row.name}
                  {row.rdns ? <span className="block text-xs font-normal text-mute">{row.rdns}</span> : null}
                </div>
                <span className="text-xs text-mute"><T>Installed</T></span>
              </div>
              <button className="mt-2 min-h-10 w-full rounded-lg bg-ink px-3 text-sm font-medium text-paper" onClick={() => connectDetected(row.provider)}>
                <T>Connect {v(row.name)}</T>
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function WalletIcon({ id }: { id: WalletId }) {
  const fill = id === "okx" ? "#F4F5F7" : "#8B92A5";
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <rect x="1" y="1" width="20" height="20" rx="5" fill="#14161B" stroke="#22252E" />
      <text x="11" y="14.5" textAnchor="middle" fontSize="8" fill={fill}>
        {id.slice(0, 2).toUpperCase()}
      </text>
    </svg>
  );
}
