"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AddressLink } from "@/components/AddressLink";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenAvatar } from "@/components/TokenAvatar";
import { useWalletSession } from "@/components/WalletSession";
import { formatOkb, formatPctChange, formatUsdCompact, formatUsdPrice, formatUsdVolume } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import { readCreatorFeeShares, readLaunchpadState, readSwapHistory, type TokenRow } from "@/lib/rpc";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";

type CreatorRow = { address: string; fees: bigint; launched: number };
type TraderRow = { address: string; volume: bigint };

export default function LeaderboardPage() {
  const wallet = useWalletSession();
  const [deployed, setDeployed] = useState(false);
  const [ready, setReady] = useState(false);
  const [topTokens, setTopTokens] = useState<TokenRow[]>([]);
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
          setTopTokens([]);
          setCreators([]);
          setTraders([]);
          return;
        }
        setTopTokens(
          [...state.tokens].sort(
            (a, b) => ((b.volume24hUsd || 0) - (a.volume24hUsd || 0)) || (b.marketCapUsd - a.marketCapUsd),
          ),
        );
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
          setTopTokens([]);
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
      <main className="mx-auto grid max-w-6xl gap-4 px-3 py-4 sm:px-4">
        <section className="panel rounded-2xl p-3">
          <h1 className="font-display text-base font-semibold">Top Markets (24h Volume)</h1>
          {!ready ? (
            <p className="mt-2 text-sm text-mute">Loading live markets…</p>
          ) : !deployed || topTokens.length === 0 ? (
            <p className="mt-2 text-sm text-mute">No live markets on this network.</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs text-mute">
                  <tr>
                    <th className="py-2 pr-3 font-normal">Token</th>
                    <th className="py-2 pr-3 font-normal">Price</th>
                    <th className="py-2 pr-3 font-normal">24h %</th>
                    <th className="py-2 pr-3 font-normal">24h Volume</th>
                    <th className="py-2 pr-3 font-normal">24h Txns</th>
                    <th className="py-2 font-normal">Market Cap</th>
                  </tr>
                </thead>
                <tbody>
                  {topTokens.map((token) => {
                    const meta = parseMetadata(token.metadataURI);
                    const chg = token.priceChange24hPct;
                    const chgClass = chg === null ? "text-mute" : chg > 0 ? "text-emerald" : chg < 0 ? "text-sell" : "text-mute";
                    const txns = (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
                    return (
                      <tr key={token.address} className="border-b border-line/60 last:border-0">
                        <td className="py-2 pr-3">
                          <Link href={`/token/${token.address}`} className="flex items-center gap-2 hover:underline">
                            <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={28} />
                            <span className="font-display font-medium">{token.name}</span>
                            <span className="text-xs text-mute">{token.symbol}</span>
                          </Link>
                        </td>
                        <td className="tabular py-2 pr-3">{formatUsdPrice(token.priceUsd)}</td>
                        <td className={`tabular py-2 pr-3 ${chgClass}`}>{formatPctChange(chg)}</td>
                        <td className="tabular py-2 pr-3 font-medium">{formatUsdVolume(token.volume24hUsd)}</td>
                        <td className="tabular py-2 pr-3 text-mute">{txns}</td>
                        <td className="tabular py-2">{formatUsdCompact(token.marketCapUsd)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="panel rounded-2xl p-3">
            <h2 className="font-display text-base font-semibold">Top Creators</h2>
            {!ready ? (
              <p className="mt-2 text-sm text-mute">Loading creators…</p>
            ) : !deployed || creators.length === 0 ? (
              <p className="mt-2 text-sm text-mute">No creators yet on this network.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {creators.map((row) => (
                  <li key={row.address} className="flex items-center justify-between gap-2 border-b border-line pb-2 last:border-0">
                    <AddressLink address={row.address} />
                    <span className="tabular text-xs text-mute">
                      {row.launched} launched · {formatOkb(row.fees)} OKB fees
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel rounded-2xl p-3">
            <h2 className="font-display text-base font-semibold">Recent Active Traders</h2>
            {!ready ? (
              <p className="mt-2 text-sm text-mute">Loading traders…</p>
            ) : !deployed || traders.length === 0 ? (
              <p className="mt-2 text-sm text-mute">No recent on-chain trades in the current RPC window.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {traders.map((row) => (
                  <li key={row.address} className="flex items-center justify-between gap-2 border-b border-line pb-2 last:border-0">
                    <AddressLink address={row.address} />
                    <span className="tabular text-xs text-ink">{formatOkb(row.volume)} OKB</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
