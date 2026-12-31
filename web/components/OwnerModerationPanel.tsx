"use client";

import { LocaleAnchor } from "@/components/LocaleAnchor";

import { useEffect, useState } from "react";
import { useWalletSession } from "@/components/WalletSession";
import { buildModerationMessage, MODERATION_OWNER, type ModerationAction, type OwnerAction } from "@/lib/moderation";
import { MAX_NOTICE_LENGTH, NO_CONTROL, parseSiteControl, siteControlDetail, type SiteControl } from "@/lib/siteControl";
import { signOkpadMessage } from "@/lib/txGuard";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

type Report = { id: string; tokenAddress: string; reason: string; details: string; reporter: string | null; createdAt: number };

function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Owner-only page: review reports and hide or unhide tokens. Every action is signed by the owner wallet. */
export function OwnerModerationPanel() {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const [reports, setReports] = useState<Report[] | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [control, setControl] = useState<SiteControl>(NO_CONTROL);
  /** Until the current state is known, saving the form could lift a pause by accident. */
  const [controlKnown, setControlKnown] = useState(false);
  const [commentToken, setCommentToken] = useState("");
  const [commentId, setCommentId] = useState("");
  const [imageId, setImageId] = useState("");
  const isOwner = wallet.account?.toLowerCase() === MODERATION_OWNER.toLowerCase();

  async function signed(action: OwnerAction, tokenAddress?: string, detail?: string) {
    if (!wallet.account) throw new Error("Connect the owner wallet first.");
    const timestamp = Date.now();
    const n = nonce();
    const msg = buildModerationMessage({ action, tokenAddress: tokenAddress ?? "", timestamp, nonce: n, detail });
    if (!wallet.walletClient) throw new Error("No wallet signer available.");
    const signature = await signOkpadMessage(wallet.walletClient, wallet.account, msg);
    const res = await fetch("/api/moderation", {
      method: en.ArtworkField.post,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, tokenAddress, timestamp, nonce: n, signature, detail }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; reports?: Report[]; hidden?: string[] };
    if (!res.ok) throw new Error(data.error || tx(en.OwnerModerationPanel.requestFailed));
    return data;
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : tx(en.OwnerModerationPanel.requestFailed));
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
      setMessage(action === "hide" ? "Token hidden from public lists." : tx(en.OwnerModerationPanel.tokenShownAgain));
    });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/site-status", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: unknown) => {
        const loaded = parseSiteControl(data);
        if (!loaded || cancelled) return;
        setControl(loaded);
        setControlKnown((data as { known?: unknown }).known === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const saveControl = (next: SiteControl) =>
    run(async () => {
      await signed("site-control", undefined, siteControlDetail(next));
      setControl(next);
      setControlKnown(true);
      // Puts the change into the copy all servers share. The extra part gets past the CDN.
      await fetch("/api/site-status?changed=" + Date.now(), { cache: "no-store" }).catch(() => undefined);
      setMessage("Saved. Open pages follow within about a minute.");
    });

  const reportedTokens = [...new Set((reports ?? []).map((r) => r.tokenAddress.toLowerCase()))];

  return (
    <div className="grid gap-4 text-sm" data-testid="owner-moderation">
      <p className="text-mute"><T k="OwnerModerationPanel.connectedWallet" vars={{ v0: wallet.account ?? "none", v1: wallet.account && !isOwner ? ". This is not the OKPad owner wallet, so actions will be rejected." : "" }} parts={{ t0: <span className="text-ink">{wallet.account ?? "none"}</span> }} /></p>
      <div className="flex flex-wrap gap-2">
        {!wallet.account ? (
          <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-ink" onClick={() => wallet.openLogin?.()}><T k="OwnerModerationPanel.connectWallet" /></button>
        ) : null}
        <button type="button" disabled={busy || !wallet.account} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void load()}><T k="OwnerModerationPanel.loadReportsSign" /></button>
      </div>

      <section className="border-t border-white/[0.06] pt-3" data-testid="site-control">
        <h2 className="font-medium text-ink"><T k="OwnerModerationPanel.emergencySwitch" /></h2>
        <p className="mt-1 text-mute"><T k="OwnerModerationPanel.thisChangesWhatOkpadFamily" /></p>
        <label className="mt-2 block text-mute">
          
          <T k="OwnerModerationPanel.noticeOnEveryPagePlain" />
          <textarea
            className="mt-1 w-full rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink"
            rows={2}
            maxLength={MAX_NOTICE_LENGTH}
            value={control.notice}
            onChange={(e) => setControl({ ...control, notice: e.target.value })}
          />
        </label>
        <label className="mt-2 flex items-center gap-2 text-ink">
          <input type="checkbox" checked={control.pauseLaunch} onChange={(e) => setControl({ ...control, pauseLaunch: e.target.checked })} />
          
          <T k="OwnerModerationPanel.pauseLaunching" />
        </label>
        <label className="mt-1 flex items-center gap-2 text-ink">
          <input type="checkbox" checked={control.pauseBuy} onChange={(e) => setControl({ ...control, pauseBuy: e.target.checked })} />
          
          <T k="OwnerModerationPanel.pauseBuying" />
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={busy || !wallet.account || !controlKnown} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void saveControl(control)}><T k="OwnerModerationPanel.saveSign" /></button>
          <button
            type="button"
            disabled={busy || !wallet.account}
            className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50"
            onClick={() => void saveControl({ ...control, pauseLaunch: true, pauseBuy: true })}
          ><T k="OwnerModerationPanel.pauseLaunchingAndBuyingNow" /></button>
        </div>
        {controlKnown ? null : (
          <p className="mt-2 text-mute"><T k="OwnerModerationPanel.theCurrentSettingsCouldnT" /></p>
        )}
        <p className="mt-2 text-xs text-mute"><T k="OwnerModerationPanel.aPauseSetWithOkpad" /></p>
      </section>

      <section className="border-t border-white/[0.06] pt-3">
        <h2 className="font-medium text-ink"><T k="OwnerModerationPanel.hideATokenByAddress" /></h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink"
            placeholder="0x…"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            aria-label={tx(en.launch_LaunchSuccess.tokenAddress)}
          />
          <button type="button" disabled={busy || !wallet.account || !manual} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void change("hide", manual)}><T k="OwnerModerationPanel.hide" /></button>
          <button type="button" disabled={busy || !wallet.account || !manual} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50" onClick={() => void change("unhide", manual)}><T k="OwnerModerationPanel.unhide" /></button>
        </div>
      </section>

      <section className="border-t border-white/[0.06] pt-3">
        <h2 className="font-medium text-ink"><T k="OwnerModerationPanel.removeACommentOrAn" /></h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <input className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink" placeholder={tx(en.OwnerModerationPanel.token0x)} value={commentToken} onChange={(e) => setCommentToken(e.target.value)} aria-label={tx(en.OwnerModerationPanel.tokenOfTheComment)} />
          <input className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink" placeholder={tx(en.OwnerModerationPanel.commentId)} value={commentId} onChange={(e) => setCommentId(e.target.value)} aria-label={tx(en.OwnerModerationPanel.commentId)} />
          <button
            type="button"
            disabled={busy || !wallet.account || !commentToken || !commentId}
            className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50"
            onClick={() =>
              void run(async () => {
                await signed("remove-comment", commentToken.trim(), commentId.trim());
                setMessage("Comment removed.");
              })
            }
          ><T k="OwnerModerationPanel.removeComment" /></button>
        </div>
        <p className="mt-1 text-xs text-mute"><T k="OwnerModerationPanel.commentIdsAreListedAt" /></p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-ink" placeholder={tx(en.OwnerModerationPanel.imageIdThe12Characters)} value={imageId} onChange={(e) => setImageId(e.target.value)} aria-label={tx(en.OwnerModerationPanel.imageId)} />
          <button
            type="button"
            disabled={busy || !wallet.account || !imageId}
            className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-50"
            onClick={() =>
              void run(async () => {
                await signed("block-image", undefined, imageId.trim());
                setMessage("Image blocked. Purge the CDN cache in Vercel to remove copies that are already cached.");
              })
            }
          ><T k="OwnerModerationPanel.blockImage" /></button>
        </div>
      </section>

      {reports ? (
        <section className="border-t border-white/[0.06] pt-3">
          <h2 className="font-medium text-ink"><T k="OwnerModerationPanel.reportedTokens" /></h2>
          {reportedTokens.length === 0 ? <p className="mt-1 text-mute"><T k="OwnerModerationPanel.noReports" /></p> : null}
          <ul className="mt-2 divide-y divide-white/[0.06]">
            {reportedTokens.map((token) => {
              const rows = reports.filter((r) => r.tokenAddress.toLowerCase() === token);
              const isHidden = hidden.some((h) => h.toLowerCase() === token);
              return (
                <li key={token} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <LocaleAnchor className="break-all text-cobalt hover:underline" href={"/token/" + token}>
                      {token}
                    </LocaleAnchor>
                    <span className="text-mute"><T k="OwnerModerationPanel.report" vars={{ v0: rows.length, v1: rows.length === 1 ? "" : "s", v2: isHidden ? ", hidden" : "" }} /></span>
                    <button
                      type="button"
                      disabled={busy}
                      className="rounded-lg border border-line px-2 py-1 text-xs text-ink disabled:opacity-50"
                      onClick={() => void change(isHidden ? "unhide" : "hide", token)}
                    >
                      {isHidden ? tx(en.OwnerModerationPanel.unhide) : tx(en.OwnerModerationPanel.hide)}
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
          <h2 className="font-medium text-ink"><T k="OwnerModerationPanel.hiddenByOwner" /></h2>
          <ul className="mt-1 text-xs text-mute">
            {hidden.map((h) => (
              <li key={h} className="break-all">{h}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {message ? <p role="status" className="text-ink">{tx(message)}</p> : null}
    </div>
  );
}
