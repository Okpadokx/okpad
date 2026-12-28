"use client";

import { useEffect, useState } from "react";
import { AddressLink } from "@/components/AddressLink";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { useWalletSession } from "@/components/WalletSession";
import { formatOkb } from "@/lib/format";
import { readCreatorFeeShares, readLaunchpadState, readSwapHistory, type TokenRow } from "@/lib/rpc";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";

type CreatorRow = { address: string; fees: bigint; launched: number };
type TraderRow = { address: string; volume: bigint };

export default function LeaderboardPage() {
  const wallet = useWalletSession();
  const [deployed, setDeployed] = useState(false);
  const [ready, setReady] = useState(false);
  const [creators, setCreators] = useState<CreatorRow[]>([]);
  const [traders, setTraders] = useState<TraderRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const state = await fetchLaunchSnapshot(wallet.chainKey).catch(() => readLaunchpadState(wallet.chainKey));
        if (cancelled) return;
        setDeployed(state.deployed);
        setReady(true);
        if (!state.deployed) {
          setCreators([]);
          setTraders([]);
          return;
        }
        setCreators(
          state.tokens.map((token) => ({ address: token.creator, fees: 0n, launched: 1 })).reduce<CreatorRow[]>((rows, row) => {
            const existing = rows.find((item) => item.address.toLowerCase() === row.address.toLowerCase());
            if (existing) existing.launched += 1;
            else rows.push(row);
            return rows;
          }, []),
        );
        const swaps = await readSwapHistory(wallet.chainKey, state.tokens).catch(() => []);
        const traderMap = new Map<string, bigint>();
        for (const swap of swaps) {
          const key = swap.trader.toLowerCase();
          traderMap.set(key, (traderMap.get(key) ?? 0n) + swap.okb);
        }
        const creatorMap = new Map<string, CreatorRow>();
        for (const token of state.tokens) {
          const key = token.creator.toLowerCase();
          const row = creatorMap.get(key) || { address: token.creator, fees: 0n, launched: 0 };
          row.launched += 1;
          creatorMap.set(key, row);
        }
        const recipients = [...new Set(state.tokens.map((token: TokenRow) => token.feeRecipient.toLowerCase()))];
        for (const recipient of recipients) {
          const shares = await readCreatorFeeShares(wallet.chainKey, recipient as `0x${string}`).catch(() => []);
          const fees = shares.reduce((sum, row) => sum + row.creatorShare, 0n);
          const existing = creatorMap.get(recipient) || { address: recipient, fees: 0n, launched: 0 };
          existing.fees = fees;
          creatorMap.set(recipient, existing);
        }
        if (cancelled) return;
        setCreators(
          [...creatorMap.values()].sort((a, b) => {
            if (a.fees === b.fees) return b.launched - a.launched;
            return a.fees > b.fees ? -1 : 1;
          }),
        );
        setTraders(
          [...traderMap.entries()]
            .map(([address, volume]) => ({ address, volume }))
            .sort((a, b) => (a.volume === b.volume ? 0 : a.volume > b.volume ? -1 : 1)),
        );
      } catch {
        if (!cancelled) {
          setCreators([]);
          setTraders([]);
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wallet.chainKey]);

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Leaderboard" />
      <main className="mx-auto grid max-w-6xl gap-4 px-3 py-4 sm:px-4 lg:grid-cols-2">
        <section className="panel rounded-2xl p-3">
          <h1 className="font-display text-base font-semibold">Top Creators</h1>
          <p className="mt-1 text-sm text-mute">Ranked by 70% fees earned, then tokens launched.</p>
          {creators.length === 0 ? (
            <p className="mt-3 text-sm text-mute">{!ready ? "Reading live markets." : deployed ? "No creator activity in the current read window." : "Awaiting deployment. Counters stay at 0."}</p>
          ) : (
            <ol className="mt-3 grid gap-2">
              {creators.map((row, index) => (
                <li key={row.address} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <span className="tabular text-mute">{index + 1}</span>
                    <AddressLink address={row.address} />
                  </span>
                  <span className="tabular text-mute">
                    {formatOkb(row.fees)} OKB · {row.launched} launched
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="panel rounded-2xl p-3">
          <h2 className="font-display text-base font-semibold">Top Traders</h2>
          <p className="mt-1 text-sm text-mute">Ranked by on-chain OKB swap volume.</p>
          {traders.length === 0 ? (
            <p className="mt-3 text-sm text-mute">{!ready ? "Reading live markets." : deployed ? "No trader volume in the current read window." : "Awaiting deployment. Counters stay at 0."}</p>
          ) : (
            <ol className="mt-3 grid gap-2">
              {traders.map((row, index) => (
                <li key={row.address} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <span className="tabular text-mute">{index + 1}</span>
                    <AddressLink address={row.address} />
                  </span>
                  <span className="tabular text-mute">{formatOkb(row.volume)} OKB</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
