"use client";

import { useState } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { useWalletSession } from "@/components/WalletSession";
import { XLAUNCH_ENABLED } from "@/lib/config";
import { signOkpadMessage } from "@/lib/txGuard";
import { xlaunchClaimMessage } from "@/lib/xlaunchClaim";

export default function XLaunchClaimPage() {
  const session = useWalletSession();
  const [xUserId, setXUserId] = useState("");
  const [note, setNote] = useState("");

  async function link() {
    if (!session.account || !session.walletClient) {
      setNote("Connect a wallet first.");
      return;
    }
    const issuedAt = Date.now();
    const message = xlaunchClaimMessage(xUserId.trim(), session.account, issuedAt);
    const signature = await signOkpadMessage(session.walletClient, session.account, message);
    const res = await fetch("/api/xlaunch/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ xUserId: xUserId.trim(), wallet: session.account, issuedAt, signature }),
    });
    const body = (await res.json()) as { ok?: boolean; reason?: string };
    setNote(res.ok && body.ok ? "Wallet linked. Creator fees can be paid to this wallet." : body.reason || "Could not link that wallet.");
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="X launch claim" />
      <main id="main" className="mx-auto w-full max-w-xl flex-1 px-4 py-10">
        <h1 className="font-display text-2xl font-semibold text-ink">X launch claim</h1>
        {!XLAUNCH_ENABLED ? (
          <p className="mt-2 text-sm text-mute">This page is off.</p>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-mute">
              If you launched a coin from an X post, link the wallet that should receive creator fees. Sign the message with that wallet.
            </p>
            <label className="mt-5 block text-sm text-ink">
              X user id
              <input
                className="mt-1 w-full rounded-lg border border-line bg-card px-3 py-2 text-sm"
                value={xUserId}
                onChange={(event) => setXUserId(event.target.value)}
              />
            </label>
            <button type="button" className="mt-4 rounded-lg bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink" onClick={() => void link()}>
              Sign and link wallet
            </button>
            {note ? <p className="mt-3 text-sm text-mute">{note}</p> : null}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
