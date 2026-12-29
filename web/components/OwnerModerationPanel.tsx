"use client";

import { useState } from "react";
import { toHex } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { buildModerationMessage, MODERATION_OWNER, type ModerationAction } from "@/lib/moderation";

type Report = { id: string; tokenAddress: string; reason: string; details: string; reporter: string | null; createdAt: number };

function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Owner-only page: review reports and hide or unhide tokens. Every action is signed by the owner wallet. */
export function OwnerModerationPanel() {
  const wallet = useWalletSession();
  const [reports, setReports] = useState<Report[] | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const isOwner = wallet.account?.toLowerCase() === MODERATION_OWNER.toLowerCase();

  async function signed(action: ModerationAction | "list", tokenAddress?: string) {
    if (!wallet.account) throw new Error("Connect the owner wallet first.");
    const timestamp = Date.now();
    const n = nonce();
    const msg = buildModerationMessage({ action, tokenAddress: tokenAddress ?? "", timestamp, nonce: n });
    let signature: string;
    if (wallet.walletClient) {
      signature = await wallet.walletClient.signMessage({ account: wallet.account, message: msg });
    } else if (wallet.provider) {
      signature = (await wallet.provider.request({ method: "personal_sign", params: [toHex(msg), wallet.account] })) as string;
    } else {
      throw new Error("No wallet signer available.");
    }
    const res = await fetch("/api/moderation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, tokenAddress, timestamp, nonce: n, signature }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; reports?: Report[]; hidden?: string[] };
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  const load = () =>
    run(async () => {
      const data = await signed("list");
      setReports(data.reports ?? []);
      setHidden(data.hidden ?? []);
    });

  const change = (action: ModerationAction, token: string) =>
    run(async () => {
      const data = await signed(action, token.trim());
      setHidden(data.hidden ?? []);
      setMessage(action === "hide" ? "Token hidden from public lists." : "Token shown again.");
    });

  const reportedTokens = [...new Set((reports ?? []).map((r) => r.tokenAddress.toLowerCase()))];

  return (
    <div className="grid gap-4 text-sm" data-testid="owner-moderation">
      <p className="text-mute">
        Connected wallet: <span className="text-ink">{wallet.account ?? "none"}</span>
        {wallet.account && !isOwner ? ". This is not the OKPad owner wallet, so actions will be rejected." : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        {!wallet.account ? (
          <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-ink" onClick={() => wallet.openLogin?.()}>
            Connect wallet
          </button>
        ) : null}
        <button type="button" disabled={busy || !wallet.account} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void load()}>
          Load reports (sign)
        </button>
      </div>

      <section className="border-t border-white/[0.06] pt-3">
        <h2 className="font-medium text-ink">Hide a token by address</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink"
            placeholder="0x…"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            aria-label="Token address"
          />
          <button type="button" disabled={busy || !wallet.account || !manual} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void change("hide", manual)}>
            Hide
          </button>
          <button type="button" disabled={busy || !wallet.account || !manual} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void change("unhide", manual)}>
            Unhide
          </button>
        </div>
      </section>

      {reports ? (
        <section className="border-t border-white/[0.06] pt-3">
          <h2 className="font-medium text-ink">Reported tokens</h2>
          {reportedTokens.length === 0 ? <p className="mt-1 text-mute">No reports.</p> : null}
          <ul className="mt-2 divide-y divide-white/[0.06]">
            {reportedTokens.map((token) => {
              const rows = reports.filter((r) => r.tokenAddress.toLowerCase() === token);
              const isHidden = hidden.some((h) => h.toLowerCase() === token);
              return (
                <li key={token} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a className="break-all text-cobalt hover:underline" href={"/token/" + token}>
                      {token}
                    </a>
                    <span className="text-mute">{rows.length} report{rows.length === 1 ? "" : "s"}{isHidden ? ", hidden" : ""}</span>
                    <button
                      type="button"
                      disabled={busy}
                      className="rounded-lg border border-line px-2 py-1 text-xs text-ink disabled:opacity-50"
                      onClick={() => void change(isHidden ? "unhide" : "hide", token)}
                    >
                      {isHidden ? "Unhide" : "Hide"}
                    </button>
                  </div>
                  <ul className="mt-1 text-xs text-mute">
                    {rows.slice(0, 5).map((r) => (
                      <li key={r.id}>
                        {r.reason}
                        {r.details ? ": " + r.details : ""} ({new Date(r.createdAt).toLocaleString()})
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {hidden.length > 0 ? (
        <section className="border-t border-white/[0.06] pt-3">
          <h2 className="font-medium text-ink">Hidden by owner</h2>
          <ul className="mt-1 text-xs text-mute">
            {hidden.map((h) => (
              <li key={h} className="break-all">{h}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {message ? <p role="status" className="text-ink">{message}</p> : null}
    </div>
  );
}
