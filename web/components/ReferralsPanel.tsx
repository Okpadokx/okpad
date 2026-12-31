"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { AddressLink } from "@/components/AddressLink";
import { useWalletSession } from "@/components/WalletSession";
import { viemChainFor } from "@/lib/chains";
import { bufferedContractGas } from "@/lib/gasBuffer";
import { waitForSuccessfulReceipt } from "@/lib/receipts";
import {
  buildReferralCodeSignMessage,
  fetchCustomCodeForAddress,
  forgetLocalReferralCode,
  lookupLocalReferralCode,
  readCustomReferralCode,
  registerReferralCode,
  saveCustomReferralCode,
  validateCustomReferralCode,
} from "@/lib/referralCodes";
import {
  buildReferralLink,
  captureReferrerFromUrl,
  clearStoredReferrer,
  extractReferralInput,
  formatAssetAmount,
  lookupReferralCode,
  normalizeReferralCode,
  normalizeReferrer,
  readOnChainReferralState,
  readStoredReferrer,
  readStoredReferrerLabel,
  REFERRAL_VAULT_ADDRESS,
  referralVaultAbi,
  referralVaultReady,
  storeReferrer,
  type OnChainReferralState,
  type ReferralAssetBalance,
} from "@/lib/referrals";
import { guarded, signOkpadMessage } from "@/lib/txGuard";
import { getPublicClient } from "@/lib/rpc";
import { walletErrorMessage } from "@/lib/wallet";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

type Feedback = { kind: "ok" | "error"; text: string } | null;

const CTA_BUTTON =
  "h-10 shrink-0 rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";
const SECONDARY_BUTTON =
  "h-10 shrink-0 rounded-lg border border-line px-3.5 text-sm font-medium text-ink transition-colors hover:border-white/25 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";
const TEXT_INPUT =
  "h-10 w-full min-w-0 rounded-lg border border-line px-3 font-mono text-sm text-ink placeholder:font-sans placeholder:text-mute";

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function ReferralsPanel() {
  const { t } = useLocale();
  const wallet = useWalletSession();
  const vaultReady = referralVaultReady();

  const [storedReferrer, setStoredReferrer] = useState<Address | null>(null);
  const [storedReferrerLabel, setStoredReferrerLabel] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<OnChainReferralState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [txStatus, setTxStatus] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Your own referral code
  const [customCode, setCustomCode] = useState<string | null>(null);
  const [editingCode, setEditingCode] = useState(false);
  const [codeDraft, setCodeDraft] = useState("");
  const [codeFeedback, setCodeFeedback] = useState<Feedback>(null);
  const [savingCode, setSavingCode] = useState(false);

  // Who invited you
  const [referrerInput, setReferrerInput] = useState("");
  const [changingReferrer, setChangingReferrer] = useState(false);
  const [referrerFeedback, setReferrerFeedback] = useState<Feedback>(null);
  const [applyingReferrer, setApplyingReferrer] = useState(false);

  const refreshStoredReferrer = useCallback(() => {
    setStoredReferrer(readStoredReferrer());
    setStoredReferrerLabel(readStoredReferrerLabel());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void captureReferrerFromUrl().then(() => {
      if (!cancelled) refreshStoredReferrer();
    });
    return () => {
      cancelled = true;
    };
  }, [refreshStoredReferrer]);

  // Load this wallet's custom code (saved in this browser, or from the shared directory on another device).
  useEffect(() => {
    setEditingCode(false);
    setCodeFeedback(null);
    if (!wallet.account) {
      setCustomCode(null);
      return;
    }
    const account = wallet.account;
    const local = readCustomReferralCode(account);
    setCustomCode(local);
    let cancelled = false;
    void fetchCustomCodeForAddress(account).then((remote) => {
      if (cancelled || !remote || remote === local) return;
      if (!local) {
        saveCustomReferralCode(account, remote);
        setCustomCode(remote);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [wallet.account]);

  const referralLink = useMemo(() => {
    if (!wallet.account) return "";
    return buildReferralLink(wallet.account, undefined, customCode);
  }, [wallet.account, customCode]);

  const refreshOnChain = useCallback(async () => {
    if (!vaultReady || !wallet.account) {
      setState(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const next = await readOnChainReferralState(wallet.chainKey, wallet.account);
      setState(next);
    } catch (err) {
      setError(walletErrorMessage(err, "Couldn't load your referral rewards. Please try again."));
    } finally {
      setLoading(false);
    }
  }, [vaultReady, wallet.account, wallet.chainKey]);

  useEffect(() => {
    void refreshOnChain();
  }, [refreshOnChain]);

  async function handleCopyLink() {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Couldn't copy the link. Please copy it manually.");
    }
  }

  async function handleShareLink() {
    if (!referralLink) return;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Join me on OKPad", url: referralLink });
        return;
      } catch {
        // Share sheet dismissed; fall back to copying.
      }
    }
    await handleCopyLink();
  }

  function startEditingCode() {
    setCodeDraft(customCode ?? "");
    setCodeFeedback(null);
    setEditingCode(true);
  }

  function cancelEditingCode() {
    setEditingCode(false);
    setCodeDraft("");
    setCodeFeedback(null);
  }

  /** Null when the code is saved. A code only this browser knows would make a link that works for nobody else. */
  async function syncCodeToDirectory(account: Address, code: string | null): Promise<Feedback> {
    if (!wallet.walletClient) return { kind: "error", text: "Nothing was changed, because your wallet isn't connected. Reconnect it and try again." };
    try {
      const issuedAt = Date.now();
      const signature = await signOkpadMessage(wallet.walletClient, account, buildReferralCodeSignMessage({ address: account, code, issuedAt }));
      const result = await registerReferralCode({ address: account, code, signature, issuedAt });
      return result.ok ? null : { kind: "error", text: result.error };
    } catch {
      return { kind: "error", text: "Nothing was changed, because the message wasn't signed in your wallet." };
    }
  }

  async function handleSaveCode() {
    if (!wallet.account) return;
    const account = wallet.account;
    const checked = validateCustomReferralCode(codeDraft);
    if (!checked.ok) {
      setCodeFeedback({ kind: "error", text: checked.error });
      return;
    }
    if (checked.code === customCode) {
      setEditingCode(false);
      return;
    }
    const localOwner = lookupLocalReferralCode(checked.code);
    if (localOwner && localOwner.toLowerCase() !== account.toLowerCase()) {
      setCodeFeedback({ kind: "error", text: `"${checked.code}" is already taken. Please pick another code.` });
      return;
    }

    setSavingCode(true);
    setCodeFeedback(null);
    const previous = customCode;
    saveCustomReferralCode(account, checked.code);
    setCustomCode(checked.code);

    const syncProblem = await syncCodeToDirectory(account, checked.code);
    if (syncProblem) {
      // Taken, or not saved: go back to the previous code.
      saveCustomReferralCode(account, previous);
      forgetLocalReferralCode(checked.code, account);
      setCustomCode(previous);
      setCodeFeedback(syncProblem);
      setSavingCode(false);
      return;
    }
    setEditingCode(false);
    setCodeDraft("");
    setCodeFeedback({ kind: "ok", text: `Saved. Your referral code is now "${checked.code}".` });
    setSavingCode(false);
  }

  async function handleResetCode() {
    if (!wallet.account || !customCode) return;
    const account = wallet.account;
    setSavingCode(true);
    const problem = await syncCodeToDirectory(account, null);
    if (problem) {
      setCodeFeedback(problem);
      setSavingCode(false);
      return;
    }
    saveCustomReferralCode(account, null);
    setCustomCode(null);
    setEditingCode(false);
    setCodeDraft("");
    setCodeFeedback({ kind: "ok", text: "Reset to your default referral code (your wallet address)." });
    setSavingCode(false);
  }

  async function handleApplyReferrer() {
    const raw = referrerInput.trim();
    if (!raw) {
      setReferrerFeedback({ kind: "error", text: "Enter a referral code or paste an invite link." });
      return;
    }
    const value = extractReferralInput(raw);
    if (!value) {
      setReferrerFeedback({ kind: "error", text: "That link doesn't contain a referral code (?ref=...)." });
      return;
    }

    setApplyingReferrer(true);
    setReferrerFeedback(null);
    try {
      let candidate = normalizeReferrer(value);
      let label: string | null = null;
      if (!candidate) {
        const checked = validateCustomReferralCode(value);
        if (!checked.ok) {
          setReferrerFeedback({
            kind: "error",
            text: "That doesn't look like a referral code. Paste the code or the full invite link.",
          });
          return;
        }
        if (customCode && checked.code === customCode) {
          setReferrerFeedback({ kind: "error", text: "That's your own referral code. Enter the code of the person who invited you." });
          return;
        }
        candidate = await lookupReferralCode(checked.code);
        if (!candidate) {
          setReferrerFeedback({ kind: "error", text: `We couldn't find the referral code "${checked.code}". Check it and try again.` });
          return;
        }
        label = checked.code;
      }

      if (wallet.account && candidate.toLowerCase() === wallet.account.toLowerCase()) {
        setReferrerFeedback({ kind: "error", text: "That's your own referral code. Enter the code of the person who invited you." });
        return;
      }

      const saved = storeReferrer(candidate, { overwrite: true, selfAddress: wallet.account, label });
      if (!saved) {
        setReferrerFeedback({ kind: "error", text: "Couldn't save that referral code. Please try again." });
        return;
      }
      refreshStoredReferrer();
      setChangingReferrer(false);
      setReferrerInput("");
      setReferrerFeedback({
        kind: "ok",
        text: `Saved. You were invited by ${label ? `"${label}" (${shortAddress(saved)})` : shortAddress(saved)}.`,
      });
    } finally {
      setApplyingReferrer(false);
    }
  }

  function handleClearReferrer() {
    clearStoredReferrer();
    refreshStoredReferrer();
    setChangingReferrer(false);
    setReferrerInput("");
    setReferrerFeedback({ kind: "ok", text: "Removed. You can enter a different referral code." });
  }

  async function handleBindReferrer() {
    if (!REFERRAL_VAULT_ADDRESS || !wallet.account || !wallet.walletClient || !storedReferrer || busyAction) return;
    setBusyAction("bind");
    setError("");
    setTxStatus("Confirm in your wallet...");
    try {
      const client = getPublicClient(wallet.chainKey);
      const gas = await bufferedContractGas(client, {
        account: wallet.account,
        address: REFERRAL_VAULT_ADDRESS,
        abi: referralVaultAbi,
        functionName: "bindReferrer",
        args: [storedReferrer],
      });
      const hash = await guarded({ walletClient: wallet.walletClient, account: wallet.account }, { kind: "bind-referrer", referrer: storedReferrer }).writeContract({
        address: REFERRAL_VAULT_ADDRESS,
        abi: referralVaultAbi,
        functionName: "bindReferrer",
        args: [storedReferrer],
        account: wallet.account,
        chain: viemChainFor(wallet.chainKey),
        gas,
      });
      setTxStatus(`Saving (${hash.slice(0, 10)}...)...`);
      await waitForSuccessfulReceipt(getPublicClient(wallet.chainKey), hash, "Referral save");
      setTxStatus("Saved.");
      await refreshOnChain();
    } catch (err) {
      setError(walletErrorMessage(err, "Couldn't save who invited you. Please try again."));
      setTxStatus("");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClaim(asset: ReferralAssetBalance) {
    if (!REFERRAL_VAULT_ADDRESS || !wallet.account || !wallet.walletClient) return;
    if (asset.claimable <= 0n || busyAction) return;
    const actionKey = asset.isNative ? "claim-native" : `claim-${asset.token}`;
    setBusyAction(actionKey);
    setError("");
    setTxStatus(`Confirm ${asset.symbol} claim in your wallet...`);
    try {
      const client = getPublicClient(wallet.chainKey);
      const gas = asset.isNative
        ? await bufferedContractGas(client, {
            account: wallet.account,
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claimNative",
          })
        : await bufferedContractGas(client, {
            account: wallet.account,
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claim",
            args: [asset.token],
          });
      const hash = asset.isNative
        ? await guarded({ walletClient: wallet.walletClient, account: wallet.account }, { kind: "claim-referral", asset: null }).writeContract({
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claimNative",
            account: wallet.account,
            chain: viemChainFor(wallet.chainKey),
            gas,
          })
        : await guarded({ walletClient: wallet.walletClient, account: wallet.account }, { kind: "claim-referral", asset: asset.token }).writeContract({
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claim",
            args: [asset.token],
            account: wallet.account,
            chain: viemChainFor(wallet.chainKey),
            gas,
          });
      setTxStatus(`Claiming ${asset.symbol} (${hash.slice(0, 10)}...)...`);
      await waitForSuccessfulReceipt(getPublicClient(wallet.chainKey), hash, "Referral claim");
      setTxStatus(`Claimed ${asset.symbol} to your wallet.`);
      await refreshOnChain();
    } catch (err) {
      setError(walletErrorMessage(err, "Couldn't claim your rewards. Please try again."));
      setTxStatus("");
    } finally {
      setBusyAction(null);
    }
  }

  const onChainReferrer = state?.boundReferrer ?? null;
  const selfCaptured =
    Boolean(wallet.account && storedReferrer) &&
    wallet.account!.toLowerCase() === storedReferrer!.toLowerCase();
  const invitedBy = onChainReferrer ?? (storedReferrer && !selfCaptured ? storedReferrer : null);
  const invitedLocked = Boolean(onChainReferrer);
  const showReferrerInput = !invitedLocked && (!invitedBy || changingReferrer);
  const displayedCode = wallet.account ? customCode ?? wallet.account : "";

  return (
    <div className="space-y-8">
      <section className="border-t border-line pt-6" data-testid="referral-link-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-ink"><T>Your code and link</T></h2>
            <p className="mt-1 max-w-prose text-sm leading-relaxed text-mute">
              {vaultReady
                ? t("Share this link. Anyone who joins through it, or enters your code, counts as invited by you.")
                : t("Your link opens OKPad and remembers in that browser who sent it. It does nothing else until referrals start.")}
            </p>
          </div>
          {!wallet.account ? (
            <button
              type="button"
              onClick={() => wallet.openLogin()}
              className={SECONDARY_BUTTON}
            >
              <T>Connect wallet</T>
            </button>
          ) : null}
        </div>

        {wallet.account ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-lg border border-line bg-paper px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-mute"><T>Your referral code</T></p>
                  <p className="mt-0.5 break-all font-mono text-sm font-semibold text-ink" data-testid="referral-code">
                    {displayedCode}
                  </p>
                  <p className="mt-0.5 text-xs text-mute">
                    {customCode ? t("Custom code") : t("Default code (your wallet address)")}
                  </p>
                </div>
                {!editingCode ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={startEditingCode}
                      data-testid="change-code"
                      className={SECONDARY_BUTTON}
                    >
                      {customCode ? t("Change code") : t("Customize")}
                    </button>
                    {customCode ? (
                      <button
                        type="button"
                        onClick={() => void handleResetCode()}
                        disabled={savingCode}
                        data-testid="reset-code"
                        className={SECONDARY_BUTTON}
                      >
                        <T>Reset to default</T>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {editingCode ? (
                <form
                  className="mt-3 flex flex-col gap-2 sm:flex-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveCode();
                  }}
                >
                  <input
                    type="text"
                    value={codeDraft}
                    onChange={(e) => {
                      setCodeDraft(e.target.value);
                      setCodeFeedback(null);
                    }}
                    placeholder="e.g. dev-okpad"
                    aria-label={t("New referral code")}
                    maxLength={40}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-testid="custom-code-input"
                    className={TEXT_INPUT}
                  />
                  <div className="flex gap-2">
                    <button type="submit" disabled={savingCode} data-testid="save-code" className={CTA_BUTTON}>
                      {savingCode ? t("Saving...") : t("Save")}
                    </button>
                    <button
                      type="button"
                      onClick={cancelEditingCode}
                      disabled={savingCode}
                      data-testid="cancel-code"
                      className={SECONDARY_BUTTON}
                    >
                      <T>Cancel</T>
                    </button>
                  </div>
                </form>
              ) : null}
              {editingCode ? (
                <p className="mt-2 text-xs text-mute">
                  <T>3-24 characters: letters, numbers, hyphens (-) and underscores (_). Saved in lowercase.</T>
                </p>
              ) : null}
              {codeFeedback ? (
                <p
                  role={codeFeedback.kind === "error" ? "alert" : "status"}
                  data-testid="code-feedback"
                  className={`mt-2 text-xs ${codeFeedback.kind === "error" ? "text-sell" : "text-ink"}`}
                >
                  {codeFeedback.text}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                readOnly
                aria-label={t("Your referral link")}
                data-testid="referral-link"
                value={referralLink}
                className="w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-xs text-ink focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  data-testid="copy-link"
                  className={SECONDARY_BUTTON}
                >
                  {copied ? t("Copied") : t("Copy link")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareLink()}
                  data-testid="share-link"
                  className={SECONDARY_BUTTON}
                >
                  <T>Share</T>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 text-sm text-mute">
            <T>Connect your wallet to get your referral code and link. You can pick your own code once connected.</T>
          </div>
        )}
      </section>

      <section className="border-t border-line pt-6" data-testid="invited-by-card">
        <h2 className="font-display text-base font-semibold text-ink"><T>Invited by someone?</T></h2>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-mute">
          <T>Enter the referral code of the person who invited you, or paste their invite link. If you opened their link,
          it&apos;s filled in for you.</T>
        </p>

        <div className="mt-3 space-y-2 text-xs">
          {invitedBy && !changingReferrer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs text-mute"><T>You were invited by</T></p>
                <p className="mt-0.5 break-all font-mono text-sm text-ink" data-testid="invited-by">
                  {storedReferrerLabel && !invitedLocked ? (
                    <>
                      <span className="font-semibold">{storedReferrerLabel}</span>{" "}
                      <span className="text-mute">({shortAddress(invitedBy)})</span>
                    </>
                  ) : (
                    <AddressLink address={invitedBy} />
                  )}
                </p>
                {invitedLocked ? (
                  <p className="mt-0.5 text-xs text-mute"><T>Confirmed, so it can&apos;t be changed.</T></p>
                ) : null}
              </div>
              {!invitedLocked ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setChangingReferrer(true);
                      setReferrerInput("");
                      setReferrerFeedback(null);
                    }}
                    data-testid="change-referrer"
                    className={SECONDARY_BUTTON}
                  >
                    <T>Change</T>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearReferrer}
                    data-testid="clear-referrer"
                    className={SECONDARY_BUTTON}
                  >
                    <T>Clear</T>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {showReferrerInput ? (
            <form
              className="flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                void handleApplyReferrer();
              }}
            >
              <input
                type="text"
                value={referrerInput}
                onChange={(e) => {
                  setReferrerInput(e.target.value);
                  setReferrerFeedback(null);
                }}
                placeholder="Enter referral code or ?ref= link"
                aria-label={t("Enter referral code")}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                data-testid="referrer-input"
                className={TEXT_INPUT}
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={applyingReferrer}
                  data-testid="apply-referrer"
                  className={CTA_BUTTON}
                >
                  {applyingReferrer ? t("Applying...") : t("Apply")}
                </button>
                {changingReferrer ? (
                  <button
                    type="button"
                    onClick={() => {
                      setChangingReferrer(false);
                      setReferrerInput("");
                      setReferrerFeedback(null);
                    }}
                    className={SECONDARY_BUTTON}
                  >
                    <T>Cancel</T>
                  </button>
                ) : null}
              </div>
            </form>
          ) : null}

          {referrerFeedback ? (
            <p
              role={referrerFeedback.kind === "error" ? "alert" : "status"}
              data-testid="referrer-feedback"
              className={`text-xs ${referrerFeedback.kind === "error" ? "text-sell" : "text-ink"}`}
            >
              {referrerFeedback.text}
            </p>
          ) : null}

          {vaultReady && wallet.account && storedReferrer && !selfCaptured && !onChainReferrer ? (
            <button
              type="button"
              disabled={busyAction !== null || !wallet.walletClient}
              onClick={() => void handleBindReferrer()}
              className={SECONDARY_BUTTON}
            >
              {busyAction === "bind" ? t("Saving...") : t("Confirm invite")}
            </button>
          ) : null}
        </div>
      </section>

      <section className="border-t border-line pt-6" data-testid="referral-rewards-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink"><T>Rewards</T></h2>
          {vaultReady && wallet.account ? (
            <button
              type="button"
              onClick={() => void refreshOnChain()}
              disabled={loading}
              className="rounded-lg border border-line bg-raised px-3 py-1.5 font-mono text-xs text-ink hover:border-ink/40 disabled:opacity-50"
            >
              {loading ? t("Refreshing...") : t("Refresh")}
            </button>
          ) : null}
        </div>

        {!vaultReady ? (
          <p className="mt-2 text-sm text-mute">
            <T>Referrals are coming soon and not active yet. Nothing is paid for invites right now.</T>
          </p>
        ) : !wallet.account ? (
          <p className="mt-2 text-sm text-mute"><T>Connect your wallet to see your rewards.</T></p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-line bg-paper p-3">
                <p className="text-[13px] text-mute"><T>Your share</T></p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink">
                  {state ? `${(state.referralBps / 100).toFixed(2).replace(/\.00$/, "")}%` : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-line bg-paper p-3">
                <p className="text-[13px] text-mute"><T>People invited</T></p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink">
                  {state ? state.referralCount.toString() : "—"}
                </p>
                <p className="mt-0.5 text-xs text-mute"><T>Traders who joined with your code</T></p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-line bg-paper">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-line text-xs text-mute">
                  <tr>
                    <th className="px-3 py-2"><T>Token</T></th>
                    <th className="px-3 py-2 text-right"><T>Ready to claim</T></th>
                    <th className="px-3 py-2 text-right"><T>Total earned</T></th>
                    <th className="px-3 py-2 text-right"><T>Total claimed</T></th>
                    <th className="px-3 py-2 text-right"><T>Action</T></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(state?.assets ?? []).map((asset) => {
                    const actionKey = asset.isNative ? "claim-native" : `claim-${asset.token}`;
                    return (
                      <tr key={asset.symbol}>
                        <td className="px-3 py-2.5 font-medium text-ink">{asset.symbol}</td>
                        <td className="px-3 py-2.5 text-right text-ink">
                          {formatAssetAmount(asset.claimable, asset.decimals)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-mute">
                          {formatAssetAmount(asset.totalEarned, asset.decimals)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-mute">
                          {formatAssetAmount(asset.totalClaimed, asset.decimals)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={asset.claimable <= 0n || busyAction !== null || !wallet.walletClient}
                            onClick={() => void handleClaim(asset)}
                            className="rounded-lg border border-line bg-raised px-2.5 py-1 text-xs text-ink hover:border-ink/40 disabled:opacity-40"
                          >
                            {busyAction === actionKey ? t("Claiming...") : t("Claim")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {txStatus ? <p className="mt-3 font-mono text-xs text-emerald">{txStatus}</p> : null}
        {error ? <p className="mt-3 font-mono text-xs text-sell">{error}</p> : null}
      </section>

      <section className="border-t border-line pt-6" data-testid="how-it-works-card">
        <h2 className="font-display text-base font-semibold text-ink"><T>How it works</T></h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-mute">
          <li><T>Share your referral link or custom code.</T></li>
          <li><T>Referrals are coming soon and not active yet, so invites do not earn anything right now.</T></li>
          <li><T>Self-referrals aren&apos;t allowed, and once someone joins through your link they stay linked to you.</T></li>
        </ul>
      </section>
    </div>
  );
}
