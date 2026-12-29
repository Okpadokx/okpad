"use client";

import { waitForSuccessfulReceipt } from "@/lib/receipts";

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
    <span className="rounded-md border border-[#00E38A]/30 bg-[#00E38A]/10 px-2 py-0.5 text-[11px] font-medium text-[#00E38A]">
      Holder Dividends
    </span>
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
      onStatus?.("Holder dividends are not available on this network yet.");
      return;
    }
    await run("Confirm activation in your wallet.", async (walletClient, account) => {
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
      await waitForSuccessfulReceipt(client, hash, "Transaction");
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
        await waitForSuccessfulReceipt(client, approveHash, "Approval");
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
      await waitForSuccessfulReceipt(client, hash, "Transaction");
      setAmount("");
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
      await waitForSuccessfulReceipt(client, hash, "Transaction");
      setAmount("");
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
        functionName: "claim",
      });
      const hash = await walletClient.writeContract({
        account,
        chain: viemChainFor(wallet.chainKey),
        address: state.pool as Address,
        abi: holderDividendPoolAbi,
        functionName: "claim",
      });
      await waitForSuccessfulReceipt(client, hash, "Transaction");
    });
  }

  async function syncRewards() {
    if (!state?.pool) return;
    await run("Confirm reward refresh in your wallet.", async (walletClient, account) => {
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
      await waitForSuccessfulReceipt(client, hash, "Transaction");
    });
  }

  const pendingLabel = quoteIsOkb
    ? `${formatOkb(state.pendingOkb)} OKB`
    : `${formatOkb(state.pendingOkb)} OKB · ${formatQuote(state.pendingQuote, quote.decimals)} ${quote.symbol}`;

  return (
    <section className={`panel rounded-2xl ${compact ? "p-3" : "p-4"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-white">Holder Dividends</h3>
        <HolderDividendsBadge />
      </div>
      <p className="mt-1 text-xs text-mute">
        Stake {token.symbol} to earn a proportional share of this token&apos;s trading fees.
      </p>
      {!state.deployed ? (
        <div className="mt-3">
          <p className="text-xs text-mute">
            Activate the dividend pool once to start staking and claiming rewards.
          </p>
          <button
            type="button"
            className="mt-2.5 rounded-xl bg-cta px-3.5 py-2 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
            disabled={busy}
            onClick={deployPool}
          >
            Activate dividend pool
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Stat label="Total Staked" value={formatTokens(state.totalStaked)} />
            <Stat label="Your Staked" value={formatTokens(state.yourStaked)} />
            <div className="col-span-2">
              <Stat label="Claimable Dividends" value={pendingLabel} accent={state.pendingOkb > 0n || state.pendingQuote > 0n} />
            </div>
          </div>
          <label className="mt-3 block text-xs text-mute">
            Stake or unstake amount
            <input
              className="mt-1 w-full rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-ink"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.0"
            />
          </label>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              className="rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
              disabled={busy}
              onClick={stake}
            >
              Stake
            </button>
            <button
              type="button"
              className="rounded-lg border border-white/[0.1] bg-white/[0.02] px-3 py-1.5 text-xs font-medium text-ink hover:border-white/25"
              disabled={busy}
              onClick={unstake}
            >
              Unstake
            </button>
            <button
              type="button"
              className="rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
              disabled={busy}
              onClick={claim}
            >
              Claim
            </button>
            <button
              type="button"
              className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-mute hover:text-ink"
              disabled={busy}
              onClick={syncRewards}
            >
              Refresh rewards
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2">
      <div className="text-[11px] text-mute">{label}</div>
      <div className={`tabular mt-0.5 text-sm font-medium ${accent ? "text-[#00E38A]" : "text-ink"}`}>{value}</div>
    </div>
  );
}

function parseAmount(value: string): bigint {
  const clean = value.trim();
  if (!clean) throw new Error("Enter a token amount.");
  const parsed = parseEther(clean);
  if (parsed <= 0n) throw new Error("Enter an amount greater than zero.");
  return parsed;
}
