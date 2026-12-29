"use client";

import { useCallback, useEffect, useState } from "react";
import { formatUnits, type Address, type WalletClient } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { holderDividendPoolAbi } from "@/lib/abi";
import { ZERO_ADDRESS } from "@/lib/config";
import { formatTokens } from "@/lib/format";
import { quoteByAddress } from "@/lib/quotes";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { readDividendState, type DividendPoolState } from "@/lib/dividends";
import { preflightContract } from "@/lib/preflight";
import { viemChainFor } from "@/lib/chains";
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";

/** Plain text label (no badge styling). */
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

export function HolderDividendsPanel({
  token,
  compact = false,
  onStatus,
}: {
  token: TokenRow;
  compact?: boolean;
  onStatus?: (value: string) => void;
}) {
  const wallet = useWalletSession();
  const [state, setState] = useState<DividendPoolState | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const next = await readDividendState(wallet.chainKey, token, wallet.account);
    setState(next);
    return next;
  }, [token, wallet.account, wallet.chainKey]);

  useEffect(() => {
    let cancelled = false;
    refresh()
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch(() => {
        if (!cancelled) setState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  if (!state?.enabled) return null;

  async function run(label: string, action: (walletClient: WalletClient, account: Address) => Promise<void>) {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      onStatus?.("Connect a wallet to claim Holder Dividends.");
      return;
    }
    setBusy(true);
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      onStatus?.(label);
      await action(wallet.walletClient, wallet.account);
      await refresh();
      onStatus?.("Holder Dividends updated.");
    } catch (err) {
      onStatus?.(walletErrorMessage(err, "Holder Dividends transaction failed"));
    } finally {
      setBusy(false);
    }
  }

  async function claimNow() {
    if (!state?.pool) return;
    const pool = state.pool;
    await run("Confirm Claim now in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account,
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "claim",
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: pool,
        abi: holderDividendPoolAbi,
        functionName: "claim",
      });
      await client.waitForTransactionReceipt({ hash });
    });
  }

  const reward = rewardMeta(state, token);
  const round = state.round;
  const hasPending = state.pending > 0n;

  return (
    <section className={"border-t border-white/[0.08] " + (compact ? "pt-3" : "pt-4")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-white">Holder Dividends</h3>
        <HolderDividendsBadge />
      </div>
      <p className="mt-1 text-xs leading-relaxed text-mute">
        Fee sharing is on for {token.symbol}. Holders earn automatically just by holding, with no staking.
        Rewards are paid in rounds based on how much and how long you hold, and sent to your wallet. Selling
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
              value={wallet.account ? formatTokens(state.yourBalance) + " " + token.symbol : "Connect wallet"}
            />
            <Stat
              label="Pending dividends"
              value={wallet.account ? formatReward(state.pending, reward.decimals) + " " + reward.symbol : "Connect wallet"}
              accent={hasPending}
            />
            <Stat
              label="Last round paid"
              value={round ? formatReward(round.lastRoundAmount, reward.decimals) + " " + reward.symbol : "0"}
            />
            <Stat
              label="Paid to holders so far"
              value={round ? formatReward(round.totalClaimed, reward.decimals) + " " + reward.symbol : "0"}
            />

          </dl>

          {round ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-3">
              <Stat
                label="Waiting for the next round"
                value={formatReward(round.undistributed, reward.decimals) + " " + reward.symbol}
              />
              <Stat
                label="Received by the pool"
                value={formatReward(round.totalReceived, reward.decimals) + " " + reward.symbol}
              />
            </dl>
          ) : null}

          {wallet.account && state.excluded ? (
            <p className="mt-3 text-xs text-mute">This wallet is excluded from dividends (the token pool, protocol contracts and burn addresses do not earn).</p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/30 disabled:opacity-50"
              disabled={busy || !wallet.account || !hasPending}
              onClick={claimNow}
            >
              Claim now
            </button>
            <span className="text-[11px] leading-relaxed text-mute">
              Optional. Dividends are sent to your wallet each round; use this to pull yours sooner.
            </span>
          </div>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-mute">{label}</dt>
      <dd className={"tabular mt-0.5 break-words text-sm font-medium " + (accent ? "text-[#00E38A]" : "text-ink")}>{value}</dd>
    </div>
  );
}
