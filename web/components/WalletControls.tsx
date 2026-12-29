"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatOkb, pillAddr } from "@/lib/format";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { WALLET_OPTIONS, matchWalletId, type DetectedProvider, type WalletId } from "@/lib/wallet";
import { useWalletSession } from "@/components/WalletSession";

export function WalletControls() {
  const wallet = useWalletSession();
  const [popover, setPopover] = useState(false);
  const { setConnectModalOpen } = wallet;

  const closeModal = useCallback(() => setConnectModalOpen(false), [setConnectModalOpen]);

  function openConnect() {
    wallet.clearConnectError();
    wallet.openLogin();
  }

  if (wallet.account) {
    return (
      <div className="relative">
        <button
          className="rounded-full border border-line bg-card px-2.5 py-1.5 text-xs tabular text-ink sm:text-sm"
          onClick={() => setPopover((open) => !open)}
        >
          <span className="sm:hidden">{pillAddr(wallet.account)}</span>
          <span className="hidden sm:inline">
            {formatOkb(wallet.balance)} OKB · {pillAddr(wallet.account)}
          </span>
        </button>
        {popover ? <AccountPopover onClose={() => setPopover(false)} /> : null}
      </div>
    );
  }

  return (
    <>
      <button className="rounded-lg bg-cta hover:bg-cta-hover px-2.5 py-1.5 text-xs font-semibold text-cta-ink sm:text-sm" onClick={openConnect}>
        {wallet.authMode === "privy" ? "Connect" : "Connect Wallet"}
      </button>
      {wallet.connectModalOpen ? <ConnectModal onClose={closeModal} /> : null}
    </>
  );
}

function AccountPopover({ onClose }: { onClose: () => void }) {
  const wallet = useWalletSession();
  const [copied, setCopied] = useState(false);
  const address = wallet.account;
  if (!address) return null;

  return (
    <div className="absolute right-0 z-40 mt-2 w-64 rounded border border-line bg-card p-3 shadow-lg" role="dialog" aria-label="Account">
      <div className="text-xs text-mute">Connected account</div>
      <div className="mt-1 tabular text-sm">{pillAddr(address)}</div>
      <div className="mt-1 text-xs tabular text-mute">{formatOkb(wallet.balance)} OKB</div>
      {wallet.walletKind ? (
        <div className="mt-2 inline-flex rounded border border-line px-1.5 py-0.5 text-[11px] text-emerald">
          {wallet.walletKind === "embedded" ? "Embedded wallet" : "External wallet"}
        </div>
      ) : null}
      <div className="mt-3 grid gap-1.5">
        <Link href="/profile" className="rounded border border-line px-2 py-1.5 text-sm" onClick={onClose}>
          Profile
        </Link>
        <button
          className="rounded border border-line px-2 py-1.5 text-left text-sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </button>
        <a
          className="rounded border border-line px-2 py-1.5 text-sm"
          href={explorerAddressUrl(wallet.chainKey, address)}
          target="_blank"
          rel="noopener noreferrer"
        >
          OKX Explorer
        </a>
        {wallet.exportEmbeddedWallet ? (
          <button
            className="rounded border border-line px-2 py-1.5 text-left text-sm"
            onClick={async () => {
              await wallet.exportEmbeddedWallet?.();
              onClose();
            }}
          >
            Export wallet
          </button>
        ) : null}
        <button
          className="rounded border border-line px-2 py-1.5 text-left text-sm"
          onClick={async () => {
            await wallet.switchMainnet();
            onClose();
          }}
        >
          Add / Switch to X Layer (196)
        </button>
        {wallet.authMode === "privy" ? (
          <button
            className="rounded border border-line px-2 py-1.5 text-left text-sm"
            onClick={() => {
              wallet.connectAnother();
              onClose();
            }}
          >
            Switch / Connect another wallet
          </button>
        ) : null}
        <button
          className="rounded border border-line px-2 py-1.5 text-left text-sm text-sell"
          onClick={() => {
            wallet.disconnect();
            onClose();
          }}
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}

function ConnectModal({ onClose }: { onClose: () => void }) {
  const wallet = useWalletSession();
  const pageUrl = typeof window === "undefined" ? "https://okpad.family" : window.location.href;
  const detectedById = useMemo(() => {
    const map = new Map<WalletId, DetectedProvider>();
    for (const row of wallet.detected) {
      const id = matchWalletId(row);
      if (id && !map.has(id)) map.set(id, row);
    }
    return map;
  }, [wallet.detected]);
  const extra = wallet.detected.filter((row) => !matchWalletId(row));
  const chain = CHAINS[wallet.chainKey];

  const clearConnectError = wallet.clearConnectError;
  useEffect(() => {
    clearConnectError();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearConnectError, onClose]);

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
      aria-label="Connect Wallet"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded border border-line bg-card p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Connect Wallet</h2>
            <p className="mt-1 text-sm text-mute">Choose a wallet for OKPad on X Layer Mainnet 196.</p>
          </div>
          <button className="rounded border border-line px-2 py-1 text-xs text-mute" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="mt-3 rounded border border-line bg-raised px-3 py-2 text-sm">
          <div className="text-xs text-mute">X Layer network</div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <span>
              App chain {chain.id}. Target X Layer 196.
            </span>
            <button
              className="rounded border border-line px-2 py-1 text-xs"
              onClick={async () => {
                wallet.clearConnectError();
                await wallet.switchMainnet();
              }}
            >
              Add / Switch to X Layer (196)
            </button>
          </div>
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
              <div key={option.id} className={`rounded border px-3 py-2 ${option.featured ? "border-ink bg-raised" : "border-line"}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <WalletIcon id={option.id} />
                    <div>
                      <div className="text-sm font-medium">{option.name}</div>
                      {option.featured ? <div className="text-[11px] text-mute">Featured for X Layer</div> : null}
                    </div>
                  </div>
                  {detected ? <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-emerald">Detected</span> : null}
                </div>
                {detected ? (
                  <button className="mt-2 w-full rounded bg-ink px-3 py-1.5 text-sm text-paper" onClick={() => connectDetected(detected.provider)}>
                    Connect {option.name}
                  </button>
                ) : option.id === "rabby" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a className="rounded border border-line px-2 py-1 text-xs" href={option.installUrl} target="_blank" rel="noopener noreferrer">
                      Install Rabby
                    </a>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a className="rounded border border-line px-2 py-1 text-xs" href={option.deepLink(pageUrl)}>
                      Open {option.name}
                    </a>
                    <a className="rounded border border-line px-2 py-1 text-xs" href={option.installUrl} target="_blank" rel="noopener noreferrer">
                      Install {option.name}
                    </a>
                  </div>
                )}
              </div>
            );
          })}
          {extra.map((row) => (
            <div key={row.uuid} className="rounded border border-line px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium">{row.name}</div>
                <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-emerald">Detected</span>
              </div>
              <button className="mt-2 w-full rounded bg-ink px-3 py-1.5 text-sm text-paper" onClick={() => connectDetected(row.provider)}>
                Connect {row.name}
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
