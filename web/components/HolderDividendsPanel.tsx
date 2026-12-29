"use client";

import { useCallback, useEffect, useState } from "react";
import { formatUnits, type Address, type WalletClient } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { plainActionError } from "@/lib/formErrors";
import { holderDividendPoolAbi } from "@/lib/abi";
import { ZERO_ADDRESS } from "@/lib/config";
import { formatTokens } from "@/lib/format";
import { quoteByAddress } from "@/lib/quotes";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { readDividendState, syncDividendPoolRewards, type DividendPoolState } from "@/lib/dividends";
import { bufferedContractGas } from "@/lib/gasBuffer";
import { preflightContract } from "@/lib/preflight";
import { waitForSuccessfulReceipt } from "@/lib/receipts";
import { viemChainFor } from "@/lib/chains";
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";

/** Plain text label (no badge or dot styling). */
export function HolderDividendsBadge() {
  return <span className="text-[11px] font-medium text-[#00E38A]">Holder fee sharing on</span>;
}

function rewardMeta(state: DividendPoolState, token: TokenRow): { symbol: string; decimals: number } {
  const asset = state.rewardAsset;
  if (!asset || asset.toLowerCase() === ZERO_ADDRESS.toLowerCase()) return { symbol: "OKB", decimals: 18 };
  const quote = quoteByAddress(asset) ?? quoteByAddress(token.quote);
  return { symbol: quote?.symbol ?? token.quoteSymbol ?? "quote", decimals: quote?.decimals ?? 18 };
}

function formatReward(value: bigint, decimals: number): string {
  const n = Number(formatUnits(value, decimals));
  if (!Number.isFinite(n)) return formatUnits(value, decimals);
  if (n === 0) return "0";
  if (n < 0.0001) return "<0.0001";
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : 4 });
}

const FAILED_PAYOUT_EXPIRY_SECONDS = 90n * 86_400n;

function formatFailedPayoutExpiry(failedAt: bigint): { expired: boolean; text: string } {
  const expiresAtSec = Number(failedAt + FAILED_PAYOUT_EXPIRY_SECONDS);
  const nowSec = Math.floor(Date.now() / 1000);
  const dateStr = new Date(expiresAtSec * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const remainingSec = expiresAtSec - nowSec;
  if (remainingSec <= 0) {
    return { expired: true, text: `Expired on ${dateStr} — claim now before it is reclaimed to the pool.` };
  }
  const days = Math.ceil(remainingSec / 86_400);
  return {
    expired: false,
    text: `Claimable until ${dateStr} (${days} day${days === 1 ? "" : "s"} left) before it returns to the pool.`,
  };
}

function formatRoundShare(userWeight: bigint, totalWeight: bigint): string {
  if (totalWeight <= 0n || userWeight <= 0n) return "0%";
  const bps = Number((userWeight * 10_000n) / totalWeight);
  const pct = bps / 100;
  if (pct < 0.01) return "<0.01%";
  return pct.toFixed(pct >= 10 ? 1 : 2) + "%";
}

export function HolderDividendsPanel({
  token,
  compact = false,
  onStatus,
  mockState,
  mockAccount,
}: {
  token: TokenRow;
  compact?: boolean;
  onStatus?: (value: string) => void;
  /** Optional pre-populated state for local preview and layout verification. */
  mockState?: DividendPoolState;
  mockAccount?: Address | null;
}) {
  const wallet = useWalletSession();
  const [liveState, setLiveState] = useState<DividendPoolState | null>(mockState ?? null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ActionNote>(null);

  const account = mockAccount !== undefined ? mockAccount : wallet.account;
  const state = mockState ?? liveState;

  const refresh = useCallback(async () => {
    if (mockState) return mockState;
    const next = await readDividendState(wallet.chainKey, token, wallet.account);
    setLiveState(next);
    return next;
  }, [mockState, token, wallet.account, wallet.chainKey]);

  useEffect(() => {
    if (mockState) return;
    let cancelled = false;
    refresh()
      .then((next) => {
        if (!cancelled) setLiveState(next);
      })
      .catch(() => {
        if (!cancelled) setLiveState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mockState, refresh]);

  if (!state?.enabled) return null;

  async function run(label: string, action: (walletClient: WalletClient, activeAccount: Address) => Promise<string | void>) {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      wallet.openLogin();
      setNote({ tone: "error", message: "Connect a wallet to claim or sync holder dividends." });
      return;
    }
    if (busy) return;
    setBusy(true);
    setNote({ tone: "info", message: label });
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const customMessage = await action(wallet.walletClient, wallet.account);
      await refresh();
      setNote({ tone: "success", message: customMessage || "Holder dividends updated." });
    } catch (err) {
      setNote({ tone: "error", message: plainActionError(err, "The holder dividends transaction failed. Try again.") });
    } finally {
      setBusy(false);
    }
  }

  async function claimNow() {
    if (!state?.pool) return;
    const pool = state.pool;
    await run("Confirm Claim now in your wallet.", async (walletClient, activeAccount) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account: activeAccount,
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "claim",
      });
      const gas = await bufferedContractGas(client, {
        account: activeAccount,
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "claim",
      });
      const hash = await walletClient.writeContract({
        account: activeAccount,
        chain: viemChainFor(wallet.chainKey),
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "claim",
        gas,
      });
      await waitForSuccessfulReceipt(client, hash, "Claim");
    });
  }

  async function syncFees() {
    if (!state?.pool) return;
    const pool = state.pool;
    await run("Confirm Sync fees in your wallet.", async (walletClient, activeAccount) => {
      const res = await syncDividendPoolRewards({
        chainKey: wallet.chainKey,
        walletClient,
        account: activeAccount,
        pool,
      });
      return res.message;
    });
  }

  const reward = rewardMeta(state, token);
  const round = state.round;
  const failedAmount = state.failedPayout?.amount ?? 0n;
  const hasFailedPayout = Boolean(account && failedAmount > 0n && state.failedPayout && state.failedPayout.failedAt > 0n);
  const failedExpiry = hasFailedPayout && state.failedPayout ? formatFailedPayoutExpiry(state.failedPayout.failedAt) : null;
  const hasPending = state.pending > 0n || failedAmount > 0n;
  const uncollectedTotal = round ? round.uncollectedFeeRouter + round.uncollectedLpShare : 0n;
  const hasRoundShare = Boolean(account && state.roundWeight && state.roundWeight.totalWeight > 0n);

  return (
    <section className={"border-t border-white/[0.08] " + (compact ? "pt-3" : "pt-4")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-white">Holder Dividends</h3>
        <HolderDividendsBadge />
      </div>
      <p className="mt-1 text-xs leading-relaxed text-mute">
        Fee sharing is on for {token.symbol}. Holders earn automatically just by holding, with no staking.
        Rewards are paid in rounds based on how much and how long you hold. The keeper pays dividends
        automatically every 15 minutes, or you can use Claim now to claim manually instead of waiting. Selling
        everything before a round closes forfeits that round.
      </p>
      {!state.deployed ? (
        <p className="mt-3 text-xs text-mute">The dividend pool for this token is not deployed yet.</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Fee sharing" value="On" accent />
            <Stat label="Rounds paid" value={state.roundsPaid !== null ? state.roundsPaid.toString() : "Unavailable"} />
            <Stat
              label="Your balance"
              value={account ? formatTokens(state.yourBalance) + " " + token.symbol : "Connect wallet"}
            />
            <Stat
              label="Pending dividends"
              value={account ? formatReward(state.pending, reward.decimals) + " " + reward.symbol : "Connect wallet"}
              accent={hasPending}
            />
            <Stat
              label="Last round paid"
              value={round ? formatReward(round.lastRoundAmount, reward.decimals) + " " + reward.symbol : "0 " + reward.symbol}
            />
            <Stat
              label="Paid to holders so far"
              value={round ? formatReward(round.totalClaimed, reward.decimals) + " " + reward.symbol : "0 " + reward.symbol}
            />
          </dl>

          {round ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-3">
              <Stat
                label="Waiting for the next round"
                value={formatReward(round.waitingRewards, reward.decimals) + " " + reward.symbol}
                note={
                  [
                    uncollectedTotal > 0n
                      ? "Includes " + formatReward(uncollectedTotal, reward.decimals) + " " + reward.symbol + " uncollected"
                      : null,
                    round.minRoundReward > 0n
                      ? "Min round payout " + formatReward(round.minRoundReward, reward.decimals) + " " + reward.symbol
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
              />
              <Stat
                label="Received by the pool"
                value={formatReward(round.totalReceived, reward.decimals) + " " + reward.symbol}
              />
              {state.parkedStream && state.parkedStream.active ? (
                <Stat
                  label="Streaming to holders over 24h"
                  value={
                    formatReward(
                      state.parkedStream.remaining + state.parkedStream.pendingNotification,
                      reward.decimals,
                    ) +
                    " " +
                    reward.symbol
                  }
                  note={
                    [
                      state.parkedStream.remaining > 0n
                        ? formatStreamRemaining(state.parkedStream.secondsRemaining) + " left in the current stream"
                        : null,
                      state.parkedStream.pendingNotification > 0n
                        ? formatReward(state.parkedStream.pendingNotification, reward.decimals) +
                          " " +
                          reward.symbol +
                          " starts streaming at the next fee sync"
                        : null,
                      "Released parked fees are paid out gradually instead of all at once",
                    ]
                      .filter(Boolean)
                      .join(" · ") || undefined
                  }
                />
              ) : null}
              {hasRoundShare && state.roundWeight ? (
                <Stat
                  label="Your current round share"
                  value={formatRoundShare(state.roundWeight.userWeight, state.roundWeight.totalWeight)}
                />
              ) : null}
            </dl>
          ) : null}

          {hasFailedPayout && failedExpiry ? (
            <div className="mt-3 border-t border-white/[0.06] pt-3 text-xs">
              <div className="font-medium text-ink">
                Undelivered payout: {formatReward(failedAmount, reward.decimals)} {reward.symbol}
              </div>
              <p className="mt-0.5 text-mute">
                An automatic wallet push could not be delivered. {failedExpiry.text} Use Claim now below to pull it directly.
              </p>
            </div>
          ) : null}

          {account && state.excluded ? (
            <p className="mt-3 text-xs text-mute">
              This wallet is excluded from dividends (the token pool, protocol contracts and burn addresses do not earn).
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/30 disabled:opacity-50"
              disabled={busy || (Boolean(account) && !hasPending)}
              onClick={claimNow}
            >
              Claim now
            </button>
            <button
              type="button"
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/30 disabled:opacity-50"
              disabled={busy}
              onClick={syncFees}
            >
              Sync fees
            </button>
          </div>
          <ActionFeedback note={note} testId="dividends-feedback" />
          <div className="mt-2">
            <span className="text-[11px] leading-relaxed text-mute">
              The keeper pays dividends automatically every 15 minutes; you can also claim manually with Claim now instead of waiting. Sync fees collects LP fees into the pool.
            </span>
          </div>
        </>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  note,
  accent = false,
}: {
  label: string;
  value: string;
  note?: string;
  accent?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-mute">{label}</dt>
      <dd className={"tabular mt-0.5 break-words text-sm font-medium " + (accent ? "text-[#00E38A]" : "text-ink")}>{value}</dd>
      {note ? <p className="mt-0.5 text-[11px] text-mute">{note}</p> : null}
    </div>
  );
}

function formatStreamRemaining(seconds: bigint): string {
  const total = seconds > 0n ? Number(seconds) : 0;
  if (total <= 0) return "under a minute";
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours === 0) return mins === 0 ? "under a minute" : mins + "m";
  return mins > 0 ? hours + "h " + mins + "m" : hours + "h";
}
