"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/LocaleLink";
import { formatOkb, pillAddr } from "@/lib/format";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { useWalletSession } from "@/components/WalletSession";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Only used without Privy, which brings its own window. */
const ConnectModal = dynamic(() => import("@/components/ConnectModal"), { ssr: false });

export function WalletControls() {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const [popover, setPopover] = useState(false);
  const { setConnectModalOpen } = wallet;
  const accountButton = useRef<HTMLButtonElement | null>(null);

  const closePopover = useCallback(() => {
    setPopover(false);
    accountButton.current?.focus({ preventScroll: true });
  }, []);
  const closeModal = useCallback(() => setConnectModalOpen(false), [setConnectModalOpen]);

  function openConnect() {
    wallet.clearConnectError();
    wallet.openLogin();
  }

  if (wallet.account) {
    return (
      <div className="relative">
        <button
          ref={accountButton}
          type="button"
          aria-expanded={popover}
          aria-haspopup="dialog"
          className="tap rounded-lg border border-line bg-card px-2.5 text-xs tabular text-ink hover:border-white/25 sm:text-sm"
          onClick={() => setPopover((open) => !open)}
        >
          <span className="md:hidden">{pillAddr(wallet.account)}</span>
          <span className="hidden md:inline"><T k="WalletControls.okb" vars={{ v0: formatOkb(wallet.balance), v1: pillAddr(wallet.account) }} /></span>
        </button>
        {popover ? <AccountPopover onClose={closePopover} /> : null}
      </div>
    );
  }

  return (
    <>
      <span className="relative">
        <button
          type="button"
          className="tap rounded-lg bg-cta px-3 text-[13px] font-semibold text-cta-ink hover:bg-cta-hover disabled:opacity-70 sm:text-sm"
          onClick={openConnect}
          onPointerEnter={wallet.warmUp}
          onFocus={wallet.warmUp}
          disabled={wallet.loginPending}
        >
          {wallet.loginPending ? tx(en.WalletControls.opening) : tx(en.docs_page.connect)}
        </button>
        {wallet.connectError && !wallet.connectModalOpen ? (
          <span role="alert" className="absolute right-0 top-full z-40 mt-2 block w-64 rounded-lg border border-line bg-card p-3 text-left text-[13px] leading-relaxed text-ink shadow-lg">
            {tx(wallet.connectError)}
            <button type="button" className="mt-1 block text-cobalt underline underline-offset-4" onClick={wallet.clearConnectError}><T k="CommandJump.close" /></button>
          </span>
        ) : null}
      </span>
      {wallet.connectModalOpen ? <ConnectModal onClose={closeModal} /> : null}
    </>
  );
}

function AccountPopover({ onClose }: { onClose: () => void }) {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const [copied, setCopied] = useState(false);
  const address = wallet.account;
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPress = (event: PointerEvent) => {
      // The parent also holds the button that toggles this, so a press there is not "outside".
      if (event.target instanceof Node && !box.current?.parentElement?.contains(event.target)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPress);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPress);
    };
  }, [onClose]);
  if (!address) return null;

  return (
    <div
      ref={box}
      tabIndex={-1}
      className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-line bg-card p-3 shadow-lg outline-none"
      role="dialog"
      aria-label={tx(en.WalletControls.account)}
    >
      <div className="text-xs text-mute"><T k="WalletControls.connectedAccount" /></div>
      <div className="mt-1 tabular text-sm">{pillAddr(address)}</div>
      <div className="mt-1 text-xs tabular text-mute"><T k="WalletControls.okb2" vars={{ v0: formatOkb(wallet.balance) }} /></div>
      {wallet.walletKind ? (
        <div className="mt-1 text-xs text-mute">{wallet.walletKind === "embedded" ? tx(en.WalletControls.walletMadeByOkpadSign) : tx(en.WalletControls.yourOwnWallet)}</div>
      ) : null}
      <div className="mt-3 grid gap-1.5">
        <Link href="/profile" className="tap flex items-center rounded-lg border border-line px-2.5 text-sm hover:border-white/25" onClick={onClose}><T k="LaunchApp.profile" /></Link>
        <button
          className="tap rounded-lg border border-line px-2.5 text-left text-sm hover:border-white/25"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? tx(en.ReferralsPanel.copied) : tx(en.WalletControls.copyAddress)}
        </button>
        <a
          className="tap flex items-center rounded-lg border border-line px-2.5 text-sm hover:border-white/25"
          href={explorerAddressUrl(wallet.chainKey, address)}
          target="_blank"
          rel="noopener noreferrer"
        ><T k="WalletControls.okxExplorer" /></a>
        {wallet.exportEmbeddedWallet ? (
          <button
            className="tap rounded-lg border border-line px-2.5 text-left text-sm hover:border-white/25"
            onClick={async () => {
              await wallet.exportEmbeddedWallet?.();
              onClose();
            }}
          ><T k="WalletControls.exportWallet" /></button>
        ) : null}
        {wallet.walletChainId !== CHAINS.mainnet.id ? (
          <button
            className="tap rounded-lg border border-line px-2.5 text-left text-sm hover:border-white/25"
            onClick={async () => {
              await wallet.switchMainnet();
              onClose();
            }}
          ><T k="WalletControls.switchToXLayer" /></button>
        ) : null}
        {wallet.authMode === "privy" ? (
          <button
            className="tap rounded-lg border border-line px-2.5 text-left text-sm hover:border-white/25"
            onClick={() => {
              wallet.connectAnother();
              onClose();
            }}
          ><T k="WalletControls.useAnotherWallet" /></button>
        ) : null}
        <button
          className="tap rounded-lg border border-line px-2.5 text-left text-sm hover:border-white/25 text-sell"
          onClick={() => {
            wallet.disconnect();
            onClose();
          }}
        ><T k="WalletControls.disconnect" /></button>
      </div>
    </div>
  );
}
