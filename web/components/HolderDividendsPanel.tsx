"use client";

import { useCallback, useEffect, useState } from "react";
import { parseEther, type Address, type WalletClient } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { erc20Abi, holderDividendFactoryAbi, holderDividendPoolAbi } from "@/lib/abi";
import { HOLDER_DIVIDEND_FACTORY_ADDRESS, holderDividendFactoryReady } from "@/lib/config";
import { formatOkb, formatQuote, formatTokens } from "@/lib/format";
import { quoteByAddress } from "@/lib/quotes";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { readDividendState, type DividendPoolState } from "@/lib/dividends";
import { preflightContract } from "@/lib/preflight";
import { viemChainFor } from "@/lib/chains";
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";

export function HolderDividendsBadge() {
  return (
    <span className="rounded-full border border-lime/40 px-2 py-0.5 text-[11px] text-lime">Holder Dividends</span>
  );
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
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const quote = quoteByAddress(token.quote);
  const quoteIsOkb = !quote || quote.kind === "okb";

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
      onStatus?.("Connect a wallet to use Holder Dividends.");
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

  async function deployPool() {
    if (!holderDividendFactoryReady()) {
      onStatus?.("HolderDividendFactory address is not configured yet.");
      return;
    }
    await run("Confirm Deploy Pool in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account,
        address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
        abi: holderDividendFactoryAbi,
        functionName: "ensurePool",
        args: [token.address],
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
        abi: holderDividendFactoryAbi,
        functionName: "ensurePool",
        args: [token.address],
      });
      await client.waitForTransactionReceipt({ hash });
    });
  }

  async function stake() {
    if (!state?.pool) return;
    const parsed = parseAmount(amount);
    await run("Confirm Stake in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      const allowance = (await client.readContract({
        address: token.address,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, state.pool as Address],
      })) as bigint;
      if (allowance < parsed) {
        const approveHash = await walletClient.writeContract({
          account,
          chain: viemChainFor(wallet.chainKey),
          address: token.address,
          abi: erc20Abi,
          functionName: "approve",
          args: [state.pool as Address, parsed],
        });
        await client.waitForTransactionReceipt({ hash: approveHash });
      }
      await preflightContract(client, {
        account,
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "stake",
        args: [parsed],
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "stake",
        args: [parsed],
      });
      await client.waitForTransactionReceipt({ hash });
    });
  }

  async function unstake() {
    if (!state?.pool) return;
    const parsed = parseAmount(amount);
    await run("Confirm Unstake in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account,
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "unstake",
        args: [parsed],
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "unstake",
        args: [parsed],
      });
      await client.waitForTransactionReceipt({ hash });
    });
  }

  async function claim() {
    if (!state?.pool) return;
    await run("Confirm Claim in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account,
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "claimAll",
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "claimAll",
      });
      await client.waitForTransactionReceipt({ hash });
    });
  }

  async function syncRewards() {
    if (!state?.pool) return;
    await run("Confirm Sync Rewards in your wallet.", async (walletClient, account) => {
      const client = getPublicClient(wallet.chainKey);
      await preflightContract(client, {
        account,
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "syncRewards",
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "syncRewards",
      });
      await client.waitForTransactionReceipt({ hash });
      if (!quoteIsOkb && quote) {
        const quoteHash = await walletClient.writeContract({
          account,
          chain: viemChainFor(wallet.chainKey),
          address: state.pool as Address,
          abi: holderDividendPoolAbi,
          functionName: "syncRewardsToken",
          args: [quote.address],
        });
        await client.waitForTransactionReceipt({ hash: quoteHash });
      }
    });
  }

  const pendingLabel = quoteIsOkb
    ? `${formatOkb(state.pendingOkb)} OKB`
    : `${formatOkb(state.pendingOkb)} OKB · ${formatQuote(state.pendingQuote, token.quoteDecimals)} ${token.quoteSymbol}`;

  if (compact) {
    return (
      <div className="rounded-xl border border-line bg-raised p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <HolderDividendsBadge />
          <span className="font-medium">
            {token.name} ({token.symbol})
          </span>
        </div>
        <div className="mt-2 grid gap-1 tabular text-mute">
          <div>Total Staked {formatTokens(state.totalStaked)}</div>
          <div>Your Staked {formatTokens(state.yourStaked)}</div>
          <div>Pending OKB / Quote Dividends {pendingLabel}</div>
        </div>
      </div>
    );
  }

  return (
    <section className="panel rounded-2xl p-3" aria-label="Holder Dividends">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Holder Dividends</h2>
        <HolderDividendsBadge />
      </div>
      <p className="mt-1 text-xs text-mute">100% of this launch’s creator fees go to token stakers.</p>
      {!state.deployed ? (
        <div className="mt-3">
          <p className="text-sm text-mute">The deterministic HolderDividendPool is not deployed yet.</p>
          <button
            type="button"
            className="mt-2 rounded-lg bg-lime px-3 py-2 text-sm font-semibold text-paper"
            disabled={busy}
            onClick={deployPool}
          >
            Deploy Pool
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Stat label="Total Staked" value={formatTokens(state.totalStaked)} />
            <Stat label="Your Staked" value={formatTokens(state.yourStaked)} />
            <Stat label="Pending OKB / Quote Dividends" value={pendingLabel} />
          </div>
          <label className="mt-3 block text-sm text-mute">
            Stake amount
            <input
              className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-ink"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.0"
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" className="rounded-lg bg-lime px-3 py-1.5 text-sm font-semibold text-paper" disabled={busy} onClick={stake}>
              Stake
            </button>
            <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm" disabled={busy} onClick={unstake}>
              Unstake
            </button>
            <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm" disabled={busy} onClick={claim}>
              Claim
            </button>
            <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-xs text-mute" disabled={busy} onClick={syncRewards}>
              Sync Rewards
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-raised px-3 py-2.5">
      <div className="text-[11px] text-mute">{label}</div>
      <div className="tabular mt-1 text-sm font-medium text-ink">{value}</div>
    </div>
  );
}

function parseAmount(value: string): bigint {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Enter a valid amount.");
  const parsed = parseEther(trimmed);
  if (parsed <= 0n) throw new Error("Enter an amount greater than zero.");
  return parsed;
}
