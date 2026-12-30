"use client";

import { useEffect, useMemo, useState } from "react";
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
import { aggregateExploreTokens, isHiddenExploreToken, isHiddenFromPublicLists, visibleExploreTokens } from "@/lib/config";

type CreatorRow = { address: string; fees: bigint; launched: number };
type TraderRow = { address: string; volume: bigint };
type SortKey = "volume" | "mc" | "change" | "txns";

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="tabular inline-flex h-6 min-w-[2rem] items-center justify-center rounded-md border border-[#00E38A]/40 bg-[#00E38A]/15 px-1.5 text-xs font-bold text-[#00E38A]">
        #1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="tabular inline-flex h-6 min-w-[2rem] items-center justify-center rounded-md border border-amber-400/35 bg-amber-400/10 px-1.5 text-xs font-bold text-amber-300">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="tabular inline-flex h-6 min-w-[2rem] items-center justify-center rounded-md border border-slate-300/25 bg-slate-300/10 px-1.5 text-xs font-bold text-slate-200">
        #3
      </span>
    );
  }
  return (
    <span className="tabular inline-flex h-6 min-w-[2rem] items-center justify-center rounded-md border border-white/[0.06] bg-white/[0.02] px-1.5 text-xs font-medium text-mute">
      #{rank}
    </span>
  );
}

function ChangePill({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <span className="tabular inline-flex rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-xs text-mute">
        —
      </span>
    );
  }
  if (value > 0) {
    return (
      <span className="tabular inline-flex rounded-md border border-[#00E38A]/30 bg-[#00E38A]/10 px-2 py-0.5 text-xs font-medium text-[#00E38A]">
        {formatPctChange(value)}
      </span>
    );
  }
  if (value < 0) {
    return (
      <span className="tabular inline-flex rounded-md border border-sell/30 bg-sell/10 px-2 py-0.5 text-xs font-medium text-sell">
        {formatPctChange(value)}
      </span>
    );
  }
  return (
    <span className="tabular inline-flex rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-xs text-mute">
      0.00%
    </span>
  );
}

export default function LeaderboardPage() {
  const wallet = useWalletSession();
  const [deployed, setDeployed] = useState(false);
  const [ready, setReady] = useState(false);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [creators, setCreators] = useState<CreatorRow[]>([]);
  const [traders, setTraders] = useState<TraderRow[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>("volume");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const state = await fetchLaunchSnapshot(wallet.chainKey).catch(() => readLaunchpadState(wallet.chainKey));
        if (cancelled) return;
        setDeployed(state.deployed);
        setReady(true);
        if (!state.deployed) {
          setTokens([]);
          setCreators([]);
          setTraders([]);
          return;
        }
        // Internal pre-launch verification tokens stay out of the Leaderboard (see HIDDEN_EXPLORE_TOKENS).
        const feedTokens = visibleExploreTokens(state.tokens);
        // Impersonation tokens are not listed, and a creator whose only launches are impersonation tokens is not ranked in Top Creators.
        // Their trades still count in the trader ranking.
        const aggregateTokens = aggregateExploreTokens(state.tokens);
        const impersonationAddresses = new Set(
          state.tokens.filter((token) => isHiddenFromPublicLists(token) && !isHiddenExploreToken(token.address)).map((token) => token.address.toLowerCase()),
        );
        setTokens(feedTokens);
        setCreators(
          feedTokens
            .map((token) => ({ address: token.creator, fees: 0n, launched: 1 }))
            .reduce<CreatorRow[]>((rows, row) => {
              const existing = rows.find((item) => item.address.toLowerCase() === row.address.toLowerCase());
              if (existing) existing.launched += 1;
              else rows.push(row);
              return rows;
            }, []),
        );
        const swaps = await readSwapHistory(wallet.chainKey, aggregateTokens).catch(() => []);
        const traderMap = new Map<string, bigint>();
        for (const swap of swaps) {
          const key = swap.trader.toLowerCase();
          traderMap.set(key, (traderMap.get(key) ?? 0n) + swap.okb);
        }
        const creatorMap = new Map<string, CreatorRow>();
        for (const token of feedTokens) {
          const key = token.creator.toLowerCase();
          const row = creatorMap.get(key) || { address: token.creator, fees: 0n, launched: 0 };
          row.launched += 1;
          creatorMap.set(key, row);
        }
        const recipients = [...new Set(feedTokens.map((token: TokenRow) => token.feeRecipient.toLowerCase()))];
        for (const recipient of recipients) {
          const shares = await readCreatorFeeShares(wallet.chainKey, recipient as `0x${string}`).catch(() => []);
          // Fees earned by the hidden pre-launch verification tokens do not count toward public creator rankings.
          const fees = shares
            .filter((row) => !isHiddenExploreToken(row.token) && !impersonationAddresses.has(row.token.toLowerCase()))
            .reduce((sum, row) => sum + row.creatorShare, 0n);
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
          setTokens([]);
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

  const sortedTokens = useMemo(() => {
    const list = [...tokens];
    list.sort((a, b) => {
      if (sortBy === "mc") return b.marketCapUsd - a.marketCapUsd;
      if (sortBy === "change") return (b.priceChange24hPct ?? -Infinity) - (a.priceChange24hPct ?? -Infinity);
      if (sortBy === "txns") {
        const at = (a.txns24h?.buys ?? 0) + (a.txns24h?.sells ?? 0);
        const bt = (b.txns24h?.buys ?? 0) + (b.txns24h?.sells ?? 0);
        return bt - at || b.marketCapUsd - a.marketCapUsd;
      }
      return (b.volume24hUsd || 0) - (a.volume24hUsd || 0) || b.marketCapUsd - a.marketCapUsd;
    });
    return list;
  }, [tokens, sortBy]);

  const sortOptions: readonly { id: SortKey; label: string }[] = [
    { id: "volume", label: "24h Volume" },
    { id: "mc", label: "Market Cap" },
    { id: "change", label: "24h %" },
    { id: "txns", label: "24h Txns" },
  ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Leaderboard" />
      <main className="mx-auto grid max-w-6xl gap-4 px-3 py-5 sm:px-4">
        {/* Top Markets */}
        <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
          <span
            aria-hidden="true"
            className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/55 to-transparent"
          />
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-white">Top Markets</h1>
              <p className="mt-0.5 text-xs text-mute">Ranked live across X Layer by trading volume, market cap, and momentum.</p>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sort markets by">
              {sortOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    sortBy === opt.id
                      ? "bg-cta text-cta-ink hover:bg-cta-hover"
                      : "border border-white/[0.08] bg-white/[0.02] text-mute hover:border-white/20 hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {!ready ? (
            <p className="mt-4 text-sm text-mute">Loading live markets…</p>
          ) : !deployed || sortedTokens.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
              <div className="font-display text-sm font-semibold text-white">No live markets yet</div>
              <p className="mt-1 text-xs text-mute">Launched tokens will appear here as soon as trading begins.</p>
            </div>
          ) : (
            <>
              {/* Desktop aligned tabular table */}
              <div className="mt-4 hidden md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-[0.12em] text-mute">
                    <tr>
                      <th className="py-2.5 pr-3 font-medium">Rank</th>
                      <th className="py-2.5 pr-3 font-medium">Token</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Price</th>
                      <th className="py-2.5 pr-3 text-right font-medium">24h %</th>
                      <th className="py-2.5 pr-3 text-right font-medium">24h Volume</th>
                      <th className="py-2.5 pr-3 text-right font-medium">24h Txns</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Market Cap</th>
                      <th className="py-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {sortedTokens.map((token, idx) => {
                      const meta = parseMetadata(token.metadataURI);
                      const txns = (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
                      return (
                        <tr
                          key={token.address}
                          className="transition-colors hover:bg-white/[0.025]"
                        >
                          <td className="py-3 pr-3">
                            <RankBadge rank={idx + 1} />
                          </td>
                          <td className="py-3 pr-3">
                            <Link href={`/token/${token.address}`} className="flex items-center gap-2.5 group">
                              <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={34} />
                              <div className="min-w-0">
                                <div className="truncate font-display text-sm font-semibold text-white group-hover:text-[#00E38A]">
                                  {token.name}
                                </div>
                                <div className="text-xs text-mute">{token.symbol}</div>
                              </div>
                            </Link>
                          </td>
                          <td className="tabular py-3 pr-3 text-right text-ink">{formatUsdPrice(token.priceUsd)}</td>
                          <td className="py-3 pr-3 text-right">
                            <ChangePill value={token.priceChange24hPct} />
                          </td>
                          <td className="tabular py-3 pr-3 text-right font-semibold text-white">
                            {formatUsdVolume(token.volume24hUsd)}
                          </td>
                          <td className="tabular py-3 pr-3 text-right text-mute">{txns}</td>
                          <td className="tabular py-3 pr-3 text-right text-ink">
                            {formatUsdCompact(token.marketCapUsd)}
                          </td>
                          <td className="py-3 text-right">
                            <Link
                              href={`/token/${token.address}`}
                              className="inline-flex rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                            >
                              Trade
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile zero-overflow stacked cards */}
              <ul className="mt-4 grid gap-2.5 md:hidden">
                {sortedTokens.map((token, idx) => {
                  const meta = parseMetadata(token.metadataURI);
                  const txns = (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
                  return (
                    <li
                      key={token.address}
                      className="rounded-xl border border-white/[0.07] bg-[#101620]/90 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <RankBadge rank={idx + 1} />
                          <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={34} />
                          <Link href={`/token/${token.address}`} className="min-w-0">
                            <div className="truncate font-display text-sm font-semibold text-white">{token.name}</div>
                            <div className="text-xs text-mute">{token.symbol}</div>
                          </Link>
                        </div>
                        <Link
                          href={`/token/${token.address}`}
                          className="shrink-0 rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                        >
                          Trade
                        </Link>
                      </div>
                      <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-2.5 text-xs">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-mute">Price</div>
                          <div className="tabular mt-0.5 font-medium text-ink">{formatUsdPrice(token.priceUsd)}</div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-mute">24h Vol</div>
                          <div className="tabular mt-0.5 font-medium text-white">{formatUsdVolume(token.volume24hUsd)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] uppercase tracking-wider text-mute">24h %</div>
                          <div className="mt-0.5">
                            <ChangePill value={token.priceChange24hPct} />
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-mute tabular">
                        <span>MC {formatUsdCompact(token.marketCapUsd)}</span>
                        <span>{txns} txns (24h)</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        {/* Top Creators & Top Traders */}
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
            <span
              aria-hidden="true"
              className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent"
            />
            <h2 className="font-display text-base font-semibold text-white">Top Creators</h2>
            <p className="mt-0.5 text-xs text-mute">Ranked by creator trading fees earned and tokens launched.</p>
            {!ready ? (
              <p className="mt-3 text-sm text-mute">Loading creators…</p>
            ) : !deployed || creators.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-6 text-center text-xs text-mute">
                No creators yet on this network.
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-white/[0.06]">
                {creators.map((row, idx) => (
                  <li key={row.address} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <RankBadge rank={idx + 1} />
                      <AddressLink address={row.address} />
                    </div>
                    <div className="shrink-0 text-right tabular">
                      <div className="text-xs font-semibold text-[#00E38A]">{formatOkb(row.fees)} OKB</div>
                      <div className="text-[11px] text-mute">
                        {row.launched} {row.launched === 1 ? "token" : "tokens"}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
            <span
              aria-hidden="true"
              className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent"
            />
            <h2 className="font-display text-base font-semibold text-white">Top Traders</h2>
            <p className="mt-0.5 text-xs text-mute">Most active wallets by recent OKB swap volume.</p>
            {!ready ? (
              <p className="mt-3 text-sm text-mute">Loading traders…</p>
            ) : !deployed || traders.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-6 text-center text-xs text-mute">
                No recent trades yet.
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-white/[0.06]">
                {traders.map((row, idx) => (
                  <li key={row.address} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <RankBadge rank={idx + 1} />
                      <AddressLink address={row.address} />
                    </div>
                    <span className="tabular shrink-0 text-xs font-semibold text-white">
                      {formatOkb(row.volume)} OKB
                    </span>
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
