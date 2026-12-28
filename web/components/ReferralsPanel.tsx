"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { AddressLink } from "@/components/AddressLink";
import { useWalletSession } from "@/components/WalletSession";
import { viemChainFor } from "@/lib/chains";
import {
  buildReferralLink,
  captureReferrerFromUrl,
  formatAssetAmount,
  normalizeReferrer,
  readOnChainReferralState,
  readStoredReferrer,
  REFERRAL_VAULT_ADDRESS,
  referralVaultAbi,
  referralVaultReady,
  type OnChainReferralState,
  type ReferralAssetBalance,
} from "@/lib/referrals";
import { getPublicClient } from "@/lib/rpc";
import { walletErrorMessage } from "@/lib/wallet";

export function ReferralsPanel() {
  const wallet = useWalletSession();
  const vaultReady = referralVaultReady();

  const [storedReferrer, setStoredReferrer] = useState<Address | null>(null);
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<OnChainReferralState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [txStatus, setTxStatus] = useState("");
  const [manualReferrer, setManualReferrer] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    const captured = captureReferrerFromUrl() ?? readStoredReferrer();
    setStoredReferrer(captured);
    if (captured) setManualReferrer(captured);
  }, []);

  const referralLink = useMemo(() => {
    if (!wallet.account) return "";
    return buildReferralLink(wallet.account);
  }, [wallet.account]);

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
      setError(walletErrorMessage(err, "Failed to read on-chain referral state."));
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
      setError("Could not copy to clipboard.");
    }
  }

  async function handleBindReferrer() {
    if (!REFERRAL_VAULT_ADDRESS || !wallet.account || !wallet.walletClient) return;
    const candidate = normalizeReferrer(manualReferrer);
    if (!candidate) {
      setError("Enter a valid non-zero EVM referrer address.");
      return;
    }
    if (candidate.toLowerCase() === wallet.account.toLowerCase()) {
      setError("Self-referral is blocked by the ReferralVault contract.");
      return;
    }
    setBusyAction("bind");
    setError("");
    setTxStatus("Confirm referrer binding in your wallet...");
    try {
      const hash = await wallet.walletClient.writeContract({
        address: REFERRAL_VAULT_ADDRESS,
        abi: referralVaultAbi,
        functionName: "bindReferrer",
        args: [candidate],
        account: wallet.account,
        chain: viemChainFor(wallet.chainKey),
      });
      setTxStatus(`Binding referrer on-chain (${hash.slice(0, 10)}...)...`);
      await getPublicClient(wallet.chainKey).waitForTransactionReceipt({ hash });
      setTxStatus("Referrer bound on-chain.");
      await refreshOnChain();
    } catch (err) {
      setError(walletErrorMessage(err, "Failed to bind referrer on-chain."));
      setTxStatus("");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClaim(asset: ReferralAssetBalance) {
    if (!REFERRAL_VAULT_ADDRESS || !wallet.account || !wallet.walletClient) return;
    if (asset.claimable <= 0n) return;
    const actionKey = asset.isNative ? "claim-native" : `claim-${asset.token}`;
    setBusyAction(actionKey);
    setError("");
    setTxStatus(`Confirm ${asset.symbol} claim in your wallet...`);
    try {
      const hash = asset.isNative
        ? await wallet.walletClient.writeContract({
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claimNative",
            account: wallet.account,
            chain: viemChainFor(wallet.chainKey),
          })
        : await wallet.walletClient.writeContract({
            address: REFERRAL_VAULT_ADDRESS,
            abi: referralVaultAbi,
            functionName: "claim",
            args: [asset.token],
            account: wallet.account,
            chain: viemChainFor(wallet.chainKey),
          });
      setTxStatus(`Claiming ${asset.symbol} (${hash.slice(0, 10)}...)...`);
      await getPublicClient(wallet.chainKey).waitForTransactionReceipt({ hash });
      setTxStatus(`Claimed ${asset.symbol} to your wallet.`);
      await refreshOnChain();
    } catch (err) {
      setError(walletErrorMessage(err, "Failed to claim referral balance."));
      setTxStatus("");
    } finally {
      setBusyAction(null);
    }
  }

  const effectiveBoundReferrer = state?.boundReferrer ?? null;
  const selfCaptured =
    Boolean(wallet.account && storedReferrer) &&
    wallet.account!.toLowerCase() === storedReferrer!.toLowerCase();

  return (
    <div className="space-y-4">
      <section className="rounded border border-line bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-mute">Shareable Link</p>
            <h2 className="mt-1 font-display text-base font-semibold text-ink">Your Referral Link</h2>
            <p className="mt-1 text-xs text-mute">
              Share this link with traders. First-touch referral attribution is captured via{" "}
              <code className="font-mono text-ink">?ref=0x...</code> and enforced immutably on-chain once bound.
            </p>
          </div>
          {!wallet.account ? (
            <button
              type="button"
              onClick={() => wallet.openLogin()}
              className="rounded border border-line bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:border-ink/40"
            >
              Connect wallet
            </button>
          ) : null}
        </div>

        {wallet.account ? (
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              aria-label="Your referral link"
              value={referralLink}
              className="w-full rounded border border-line bg-paper px-3 py-2 font-mono text-xs text-ink focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="shrink-0 rounded border border-line bg-raised px-4 py-2 font-mono text-xs font-medium text-ink hover:border-ink/40"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        ) : (
          <div className="mt-4 rounded border border-line bg-paper px-3 py-2.5 font-mono text-xs text-mute">
            Connect your wallet to generate your personal <span className="text-ink">okpad.family/?ref=0x...</span>{" "}
            link.
          </div>
        )}
      </section>

      <section className="rounded border border-line bg-card p-4 sm:p-5">
        <p className="font-mono text-[11px] uppercase tracking-wider text-mute">Attribution</p>
        <h2 className="mt-1 font-display text-base font-semibold text-ink">Your Bound Referrer</h2>

        <div className="mt-3 space-y-2 text-xs">
          {effectiveBoundReferrer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-paper px-3 py-2.5">
              <span className="text-mute">On-chain referrer (immutable)</span>
              <AddressLink address={effectiveBoundReferrer} />
            </div>
          ) : storedReferrer && !selfCaptured ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-paper px-3 py-2.5">
              <span className="text-mute">Captured from referral link (local)</span>
              <AddressLink address={storedReferrer} />
            </div>
          ) : (
            <div className="rounded border border-line bg-paper px-3 py-2.5 text-mute">
              No referrer bound for this session yet.
            </div>
          )}

          {vaultReady && wallet.account && !effectiveBoundReferrer ? (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={manualReferrer}
                onChange={(e) => setManualReferrer(e.target.value)}
                placeholder="0x... referrer address"
                aria-label="Referrer address to bind on-chain"
                className="w-full rounded border border-line bg-paper px-3 py-2 font-mono text-xs text-ink placeholder:text-mute/60 focus:border-ink/40 focus:outline-none"
              />
              <button
                type="button"
                disabled={busyAction !== null || !wallet.walletClient}
                onClick={() => void handleBindReferrer()}
                className="shrink-0 rounded border border-line bg-raised px-4 py-2 font-mono text-xs font-medium text-ink hover:border-ink/40 disabled:opacity-50"
              >
                {busyAction === "bind" ? "Binding..." : "Bind on-chain"}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section className="rounded border border-line bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-mute">Pull-Based Vault</p>
            <h2 className="mt-1 font-display text-base font-semibold text-ink">On-Chain Referral Earnings</h2>
          </div>
          {vaultReady && wallet.account ? (
            <button
              type="button"
              onClick={() => void refreshOnChain()}
              disabled={loading}
              className="rounded border border-line bg-raised px-3 py-1.5 font-mono text-xs text-ink hover:border-ink/40 disabled:opacity-50"
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          ) : null}
        </div>

        {!vaultReady ? (
          <div className="mt-4 rounded border border-line bg-paper p-4 text-xs leading-relaxed text-mute">
            <p className="font-medium text-ink">
              Referral links are active now; on-chain vault claiming activates at ReferralVault deployment.
            </p>
            <p className="mt-1.5">
              Visiting any <code className="font-mono text-ink">?ref=0x...</code> link stores the referrer in your
              browser (<code className="font-mono text-ink">okpad_referrer</code>). Once{" "}
              <code className="font-mono text-ink">NEXT_PUBLIC_REFERRAL_VAULT_ADDRESS</code> is configured after
              mainnet deployment, live referral counts, accrued ERC-20 and native OKB balances, and one-click claims
              appear here automatically.
            </p>
          </div>
        ) : !wallet.account ? (
          <div className="mt-4 rounded border border-line bg-paper p-4 text-xs text-mute">
            Connect your wallet to read your on-chain referral count and claimable vault balances.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded border border-line bg-paper p-3">
                <p className="font-mono text-[11px] uppercase text-mute">Active Share</p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink">
                  {state ? `${(state.referralBps / 100).toFixed(2).replace(/\.00$/, "")}%` : "—"}
                </p>
                <p className="mt-0.5 text-[11px] text-mute">
                  Hard cap: {state ? `${(state.maxReferralBps / 100).toFixed(0)}%` : "25%"}
                </p>
              </div>
              <div className="rounded border border-line bg-paper p-3">
                <p className="font-mono text-[11px] uppercase text-mute">Bound Traders</p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink">
                  {state ? state.referralCount.toString() : "—"}
                </p>
                <p className="mt-0.5 text-[11px] text-mute">First-touch on-chain count</p>
              </div>
              <div className="rounded border border-line bg-paper p-3">
                <p className="font-mono text-[11px] uppercase text-mute">Vault Contract</p>
                <div className="mt-1 font-mono text-xs text-ink">
                  {REFERRAL_VAULT_ADDRESS ? (
                    <AddressLink address={REFERRAL_VAULT_ADDRESS} />
                  ) : (
                    "—"
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-mute">Non-custodial pull claims</p>
              </div>
            </div>

            <div className="overflow-x-auto rounded border border-line bg-paper">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-line text-[11px] uppercase text-mute">
                  <tr>
                    <th className="px-3 py-2">Asset</th>
                    <th className="px-3 py-2 text-right">Claimable</th>
                    <th className="px-3 py-2 text-right">Total Earned</th>
                    <th className="px-3 py-2 text-right">Total Claimed</th>
                    <th className="px-3 py-2 text-right">Action</th>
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
                            className="rounded border border-line bg-raised px-2.5 py-1 text-xs text-ink hover:border-ink/40 disabled:opacity-40"
                          >
                            {busyAction === actionKey ? "Claiming..." : "Claim"}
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

      <section className="rounded border border-line bg-card p-4 sm:p-5">
        <p className="font-mono text-[11px] uppercase tracking-wider text-mute">Contract Invariants</p>
        <ul className="mt-2 space-y-1.5 text-xs text-mute">
          <li>
            <span className="font-mono text-ink">First-touch immutable binding:</span> a trader&apos;s referrer cannot
            be overwritten or hijacked once bound.
          </li>
          <li>
            <span className="font-mono text-ink">Anti-abuse guards:</span> zero-address referrers, self-referrals, and
            2-hop circular referral loops revert on-chain.
          </li>
          <li>
            <span className="font-mono text-ink">Non-custodial solvency:</span> referral share is hard-capped at 25%
            (2500 bps) with pull-based claims and no admin withdrawal of user balances.
          </li>
        </ul>
      </section>
    </div>
  );
}
