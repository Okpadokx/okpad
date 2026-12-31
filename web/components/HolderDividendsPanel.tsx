"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, type Address, type WalletClient } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { plainActionError } from "@/lib/formErrors";
import { ZERO_ADDRESS } from "@/lib/config";
import { formatTokens } from "@/lib/format";
import { quoteByAddress } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { readDividendState, syncDividendPoolRewards, type DividendPoolState } from "@/lib/dividends";
import { claimWalletDividends } from "@/lib/earningsReads";
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** Plain text label (no badge or dot styling). */
export function HolderDividendsBadge() {
  return <span className="text-[11px] font-medium text-chrome"><T>Holder fee sharing on</T></span>;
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
    return { expired: true, text: `Expired on ${dateStr}. Claim now, before it goes back to the pool.` };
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
  const { t } = useLocale();
  const wallet = useWalletSession();
  const [liveState, setLiveState] = useState<DividendPoolState | null>(mockState ?? null);
  const [busy, setBusy] = useState(false);
  /** State updates land after a second click can, so the lock is a ref. */
  const lock = useRef(false);
  const [note, setNote] = useState<ActionNote>(null);

  const account = mockAccount !== undefined ? mockAccount : wallet.account;
  const state = mockState ?? liveState;

  const refresh = useCallback(async () => {
    if (mockState) return mockState;
    return readDividendState(wallet.chainKey, token, wallet.account);
  }, [mockState, token, wallet.account, wallet.chainKey]);
  /** The read for the wallet and token on screen now, for use after a transaction that took a while. */
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;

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
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNote({ tone: "info", message: label });
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const customMessage = await action(wallet.walletClient, wallet.account);
      // The transaction is done. Figures that can't be read again right now don't change that.
      await latestRefresh.current().then(setLiveState, () => undefined);
      setNote({ tone: "success", message: customMessage || "Holder dividends updated." });
    } catch (err) {
      setNote({ tone: "error", message: plainActionError(err, "The holder dividends transaction failed. Try again.") });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const showSummary = (message: string) => (detail: string) => setNote({ tone: "info", message, detail });

  async function claimNow() {
    if (!state?.pool) return;
    const pool = state.pool;
    await run("Confirm Claim now in your wallet.", async (walletClient, activeAccount) => {
      await claimWalletDividends({ chainKey: wallet.chainKey, walletClient, account: activeAccount, pool, onConfirm: showSummary("Confirm Claim now in your wallet.") });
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
        onConfirm: showSummary("Confirm Sync fees in your wallet."),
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
        <h3 className="font-display text-sm font-semibold text-white"><T>Holder Dividends</T></h3>
        <HolderDividendsBadge />
      </div>
      <p className="mt-1 text-xs leading-relaxed text-mute">
        <T>Fee sharing is on for {v(token.symbol)}. Holders earn automatically just by holding, with no staking.
        Rewards are paid in rounds based on how much and how long you hold. The keeper pays dividends
        automatically every 15 minutes, or you can use Claim now to claim manually instead of waiting. Selling
        everything before a round closes forfeits that round.</T>
      </p>
      {!state.deployed ? (
        <p className="mt-3 text-xs text-mute"><T>The dividend pool for this token is not deployed yet.</T></p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label={t("Fee sharing")} value={t("On")} accent />
            <Stat label={t("Rounds paid")} value={state.roundsPaid !== null ? state.roundsPaid.toString() : t("Unavailable")} />
            <Stat
              label={t("Your balance")}
              value={account ? formatTokens(state.yourBalance) + " " + token.symbol : t("Connect wallet")}
            />
            <Stat
              label={t("Pending dividends")}
              value={account ? formatReward(state.pending, reward.decimals) + " " + reward.symbol : t("Connect wallet")}
              accent={hasPending}
            />
            <Stat
              label={t("Last round paid")}
              value={round ? formatReward(round.lastRoundAmount, reward.decimals) + " " + reward.symbol : "0 " + reward.symbol}
            />
            <Stat
              label={t("Paid to holders so far")}
              value={round ? formatReward(round.totalClaimed, reward.decimals) + " " + reward.symbol : "0 " + reward.symbol}
            />
          </dl>

          {round ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-3">
              <Stat
                label={t("Waiting for the next round")}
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
                label={t("Received by the pool")}
                value={formatReward(round.totalReceived, reward.decimals) + " " + reward.symbol}
              />
              {state.parkedStream && state.parkedStream.active ? (
                <Stat
                  label={t("Streaming to holders over 24h")}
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
                  label={t("Your current round share")}
                  value={formatRoundShare(state.roundWeight.userWeight, state.roundWeight.totalWeight)}
                />
              ) : null}
            </dl>
          ) : null}

          {hasFailedPayout && failedExpiry ? (
            <div className="mt-3 border-t border-white/[0.06] pt-3 text-xs">
              <div className="font-medium text-ink">
                <T>Undelivered payout: {v(formatReward(failedAmount, reward.decimals))} {v(reward.symbol)}</T>
              </div>
              <p className="mt-0.5 text-mute">
                <T>An automatic wallet push could not be delivered. {v(failedExpiry.text)} Use Claim now below to pull it directly.</T>
              </p>
            </div>
          ) : null}

          {account && state.excluded ? (
            <p className="mt-3 text-xs text-mute">
              <T>This wallet is excluded from dividends (the token pool, protocol contracts and burn addresses do not earn).</T>
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/30 disabled:opacity-50"
              disabled={busy || (Boolean(account) && !hasPending)}
              onClick={claimNow}
            >
              <T>Claim now</T>
            </button>
            <button
              type="button"
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/30 disabled:opacity-50"
              disabled={busy}
              onClick={syncFees}
            >
              <T>Sync fees</T>
            </button>
          </div>
          <ActionFeedback note={note} testId="dividends-feedback" />
          <div className="mt-2">
            <span className="text-[11px] leading-relaxed text-mute">
              <T>The keeper pays dividends automatically every 15 minutes; you can also claim manually with Claim now instead of waiting. Sync fees collects LP fees into the pool.</T>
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
      <dd className={"tabular mt-0.5 break-words text-sm font-medium " + (accent ? "text-chrome" : "text-ink")}>{value}</dd>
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
