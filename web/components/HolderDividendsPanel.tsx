"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, type Address, type WalletClient } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { ghostButton, primaryButton } from "@/components/earn/styles";
import { plainActionError } from "@/lib/formErrors";
import { ZERO_ADDRESS } from "@/lib/config";
import { aboutUsd, formatRelativeTime, formatTokens, formatUsdVolume } from "@/lib/format";
import { quoteByAddress } from "@/lib/quotes";
import type { TokenRow } from "@/lib/rpc";
import { readDividendState, syncDividendPoolRewards, type DividendPoolState } from "@/lib/dividends";
import { claimWalletDividends } from "@/lib/earningsReads";
import { assertSelectedChain } from "@/lib/wallet";

const REFRESH_MS = 20_000;
/** The server reads new payouts from X Layer about this often. */
const RECEIVED_REFRESH_MS = 60_000;

function rewardMeta(state: DividendPoolState | null, token: TokenRow): { symbol: string; decimals: number } {
  const asset = state?.rewardAsset ?? token.quote;
  if (!asset || asset.toLowerCase() === ZERO_ADDRESS.toLowerCase()) return { symbol: "OKB", decimals: 18 };
  const quote = quoteByAddress(asset) ?? quoteByAddress(token.quote);
  return { symbol: quote?.symbol ?? token.quoteSymbol ?? "quote", decimals: quote?.decimals ?? token.quoteDecimals ?? 18 };
}

function formatReward(value: bigint, decimals: number): string {
  const n = Number(formatUnits(value, decimals));
  if (!Number.isFinite(n)) return formatUnits(value, decimals);
  if (n === 0) return "0";
  if (n < 0.000001) return "<0.000001";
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
    return { expired: true, text: `Expired on ${dateStr}. Claim now, before it goes back to the other holders.` };
  }
  const days = Math.ceil(remainingSec / 86_400);
  return {
    expired: false,
    text: `Claimable until ${dateStr} (${days} day${days === 1 ? "" : "s"} left) before it goes back to the other holders.`,
  };
}

function formatRoundShare(userWeight: bigint, totalWeight: bigint): string {
  if (totalWeight <= 0n || userWeight <= 0n) return "0%";
  const bps = Number((userWeight * 10_000n) / totalWeight);
  const pct = bps / 100;
  if (pct < 0.01) return "<0.01%";
  return pct.toFixed(pct >= 10 ? 1 : 2) + "%";
}

/** What one wallet has already been sent, from the payout history on OKPad's server. Null when it is not known. */
function useReceived(chainKey: string, token: string, account: string | null, version: number): bigint | null | undefined {
  const [data, setData] = useState<{ account: string; paid: bigint | null } | null>(null);
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    const load = () => fetch(`/api/token/${token}/rewards?chain=${chainKey}&wallet=${account}`, { signal: AbortSignal.timeout(60_000) })
      .then((res) => (res.ok ? (res.json() as Promise<{ paid?: string | null }>) : { paid: null }))
      .then((body) => (typeof body.paid === "string" ? BigInt(body.paid) : null))
      .catch(() => null)
      .then((paid) => {
        if (!cancelled) setData({ account, paid });
      });
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, RECEIVED_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [chainKey, token, account, version]);
  return data && data.account === account ? data.paid : undefined;
}

/** What this coin has paid its holders, what is next, and the connected wallet's part of it. */
export function HolderDividendsPanel({ token }: { token: TokenRow }) {
  const wallet = useWalletSession();
  const { account, chainKey } = wallet;
  const [read, setRead] = useState<{ account: string | null; state: DividendPoolState } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"" | "claim" | "share">("");
  const [done, setDone] = useState(0);
  /** State updates land after a second click can, so the lock is a ref. */
  const lock = useRef(false);
  const [note, setNote] = useState<ActionNote>(null);
  const received = useReceived(chainKey, token.address, account, done);
  const latestToken = useRef(token);
  latestToken.current = token;

  const refresh = useCallback(async () => ({ account, state: await readDividendState(chainKey, latestToken.current, account) }), [account, chainKey]);
  /** The read for the wallet on screen now, for use after a transaction that took a while. */
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      refresh()
        .then((next) => {
          if (cancelled) return;
          setRead(next);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh, token.address]);

  async function run(kind: "claim" | "share", ask: string, action: (walletClient: WalletClient, activeAccount: Address) => Promise<string>) {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      wallet.openLogin();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(kind);
    setNote({ tone: "info", message: ask });
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const message = await action(wallet.walletClient, wallet.account);
      // The transaction is done. Figures that can't be read again right now don't change that.
      await latestRefresh.current().then(setRead, () => undefined);
      setDone((n) => n + 1);
      setNote({ tone: "success", message });
    } catch (err) {
      setNote({ tone: "error", message: plainActionError(err, "The transaction failed. Try again.") });
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  const state = read?.state ?? null;
  const pool = state?.pool ?? null;
  const showSummary = (message: string) => (detail: string) => setNote({ tone: "info", message, detail });

  async function claimNow() {
    if (!pool) return;
    const ask = "Confirm the claim in your wallet.";
    await run("claim", ask, async (walletClient, activeAccount) => {
      await claimWalletDividends({ chainKey, walletClient, account: activeAccount, pool, onConfirm: showSummary(ask) });
      return "Your rewards were sent to your wallet.";
    });
  }

  async function shareOut() {
    if (!pool) return;
    const ask = "Confirm the payout in your wallet.";
    await run("share", ask, async (walletClient, activeAccount) => {
      return (await syncDividendPoolRewards({ chainKey, walletClient, account: activeAccount, pool, onConfirm: showSummary(ask) })).message;
    });
  }

  const reward = rewardMeta(state, token);
  const amount = (value: bigint) => formatReward(value, reward.decimals) + " " + reward.symbol;
  const usd = (value: bigint): string | undefined =>
    token.quoteUsd > 0 && value > 0n ? aboutUsd(token) + formatUsdVolume(Number(formatUnits(value, reward.decimals)) * token.quoteUsd) : undefined;
  const round = state?.round ?? null;
  // Figures of the wallet that was connected before are never shown as this wallet's.
  const mine = state && account && read?.account === account ? state : null;
  const failedAmount = mine?.failedPayout?.amount ?? 0n;
  const failedAt = mine?.failedPayout?.failedAt ?? 0n;
  const canClaim = Boolean(mine && mine.pending > 0n);

  return (
    <section aria-labelledby="holder-rewards-heading" className="border-t border-white/[0.08] pt-4" data-testid="holder-rewards">
      <h2 id="holder-rewards-heading" className="font-display text-sm font-semibold text-ink">Holder rewards</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-mute">
        Hold {token.symbol} and you earn a share of its trading fees, paid in {reward.symbol}. You don&apos;t need to stake.
      </p>
      {failed ? (
        <p className="mt-2 text-[13px] text-sell" role="status">
          {state ? "The newest numbers could not be loaded. These are from a moment ago." : "The reward numbers could not be loaded. This page tries again by itself."}
        </p>
      ) : null}
      {!state ? (
        failed ? null : <p className="mt-3 text-[13px] text-mute" role="status">Loading the numbers…</p>
      ) : !state.enabled || !state.deployed || !round ? (
        <p className="mt-3 text-[13px] text-mute">The payout contract of this coin was not found.</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Paid to holders so far" value={amount(round.totalClaimed)} note={usd(round.totalClaimed)} large />
            <Stat
              label="Last payout"
              value={state.roundsPaid === null ? "Could not be loaded" : state.roundsPaid === 0n ? "None yet" : amount(round.lastRoundAmount)}
              note={state.roundsPaid && round.lastRoundClosedAt ? formatRelativeTime(Number(round.lastRoundClosedAt)) : undefined}
            />
            <Stat
              label="Waiting for the next payout"
              value={(round.waitingIncomplete ? "At least " : "") + amount(round.waitingRewards)}
              note={round.waitingIncomplete ? "Part of it could not be loaded" : usd(round.waitingRewards)}
            />
          </dl>

          <div className="mt-4 border-t border-white/[0.06] pt-3">
            {!account ? (
              <>
                <p className="text-[13px] text-mute">Connect your wallet to see what you have earned.</p>
                <button type="button" className={ghostButton + " mt-3 w-full"} onClick={() => wallet.openLogin()}>
                  Connect wallet
                </button>
              </>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <Stat label="You can claim" value={mine ? amount(mine.pending) : "Loading…"} note={mine ? usd(mine.pending) : undefined} large />
                  <Stat label="Already sent to you" value={received === undefined ? "Loading…" : received === null ? "Could not be loaded" : amount(received)} note={received ? usd(received) : undefined} />
                </dl>
                {failedAmount > 0n && failedAt > 0n ? (
                  <p className="mt-3 text-[13px] leading-relaxed text-ink">
                    {amount(failedAmount)} could not be sent to your wallet. {formatFailedPayoutExpiry(failedAt).text}
                  </p>
                ) : null}
                {mine?.excluded ? <p className="mt-3 text-[13px] text-mute">This address does not earn. Pools, OKPad contracts and burn addresses are left out.</p> : null}
                <button
                  type="button"
                  data-testid="rewards-claim"
                  className={(canClaim ? primaryButton : ghostButton) + " mt-3 w-full"}
                  disabled={busy !== "" || !canClaim}
                  aria-busy={busy === "claim"}
                  onClick={() => void claimNow()}
                >
                  {busy === "claim" ? "Claiming…" : canClaim ? "Claim" : "Nothing to claim yet"}
                </button>
              </>
            )}
            <ActionFeedback note={note} testId="dividends-feedback" />
            <p className="mt-2 text-xs leading-relaxed text-mute">
              Payouts also reach your wallet automatically, usually within about an hour once enough fees are waiting. Very small amounts wait and add up.
            </p>
          </div>

          <details className="mt-3 text-[13px] leading-relaxed text-mute">
            <summary className="cursor-pointer text-ink">How payouts work</summary>
            <ul className="mt-2 grid gap-1.5">
              <li>Your part depends on how many tokens you hold and for how long.</li>
              <li>If you sell all your tokens before a payout, you lose your part of that payout.</li>
              {round.minRoundReward > 0n ? <li>A payout needs at least {amount(round.minRoundReward)}, and there are at least 5 minutes between payouts.</li> : null}
              {state.parkedStream?.active ? (
                <li>
                  {amount(state.parkedStream.remaining + state.parkedStream.pendingNotification)} from older fees is added little by little
                  {state.parkedStream.secondsRemaining > 0n ? ` over the next ${formatStreamRemaining(state.parkedStream.secondsRemaining)}` : " over 24 hours"}.
                </li>
              ) : null}
              {mine && mine.eligibleBalance > 0n ? (
                <li>
                  You hold {formatTokens(mine.eligibleBalance)} {token.symbol}
                  {mine.roundWeight && mine.roundWeight.totalWeight > 0n ? `. Your part of the next payout is ${formatRoundShare(mine.roundWeight.userWeight, mine.roundWeight.totalWeight)} right now.` : "."}
                </li>
              ) : null}
            </ul>
            {account && round.waitingRewards > 0n ? (
              <>
                <p className="mt-2">Anyone can start the next payout without waiting for OKPad. You pay the network gas.</p>
                <button type="button" className={ghostButton + " mt-2"} disabled={busy !== ""} aria-busy={busy === "share"} onClick={() => void shareOut()}>
                  {busy === "share" ? "Working…" : "Start the payout"}
                </button>
              </>
            ) : null}
          </details>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, note, large = false }: { label: string; value: string; note?: string; large?: boolean }) {
  return (
    <div className={"min-w-0" + (large ? " col-span-2" : "")}>
      <dt className="text-[13px] text-mute">{label}</dt>
      <dd className={"tabular mt-0.5 break-words font-semibold text-ink " + (large ? "text-xl" : "text-sm")}>{value}</dd>
      {note ? <dd className="tabular mt-0.5 text-xs text-mute">{note}</dd> : null}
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
