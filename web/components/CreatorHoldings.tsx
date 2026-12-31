"use client";

import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

type Holdings = {
  boughtAtLaunch: boolean | null;
  launchBuyTokens: string;
  launchBuyPaid: string;
  launchTxHash: string | null;
  currentBalance: string;
  currentShareBps: number;
  launchBuyShareBps: number;
  earlyBuyers?: { wallets: number; tokens: string; shareBps: number; blocks: number } | null;
};

/** What changed since the launch buy. A balance can't tell a sale from a move, so neither does this. */
export function creatorChange(data: Pick<Holdings, "boughtAtLaunch" | "launchBuyTokens" | "currentBalance">): string | null {
  if (!data.boughtAtLaunch) return null;
  const bought = BigInt(data.launchBuyTokens);
  const now = BigInt(data.currentBalance);
  if (now >= bought) return "Still holds everything bought at launch.";
  const pct = Number(((bought - now) * 1000n) / bought) / 10;
  return `Has sold or moved ${now === 0n ? "all" : `${pct < 0.1 ? en.CreatorHoldings.lessThan01 : pct}%`} of the launch buy.`;
}

function fmtTokens(value: string): string {
  const n = Number(formatUnits(BigInt(value), 18));
  if (!Number.isFinite(n)) return formatUnits(BigInt(value), 18);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(2) + "K";
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function fmtPaid(value: string, decimals: number): string {
  const n = Number(formatUnits(BigInt(value), decimals));
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/** The server sends hundredths of a percent: 322.58 is 3.23%. */
export function fmtShare(bps: number): string {
  const pct = bps / 100;
  if (pct > 0 && pct < 0.01) return "<0.01%";
  return pct.toFixed(2) + "%";
}

/** Shows how much the creator bought in the launch transaction and how much the creator holds now. */
export function CreatorHoldings({
  tokenAddress,
  quoteSymbol,
  quoteDecimals,
  explorer,
  chainKey = "mainnet",
  symbol = "tokens",
}: {
  tokenAddress: string;
  quoteSymbol: string;
  quoteDecimals: number;
  explorer?: string;
  chainKey?: string;
  symbol?: string;
}) {
  const { tx } = useLocale();
  const [data, setData] = useState<Holdings | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailed(false);
    fetch("/api/token/" + tokenAddress + "/creator?chain=" + encodeURIComponent(chainKey), { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("unavailable");
        return (await res.json()) as Holdings;
      })
      .then((rows) => {
        if (!cancelled) setData(rows);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [tokenAddress, chainKey]);

  const change = data ? creatorChange(data) : null;
  const early = data?.earlyBuyers;
  return (
    <section aria-labelledby="creator-heading" data-testid="creator-holdings">
      <h2 id="creator-heading" className="font-display text-sm font-semibold text-ink"><T k="CreatorHoldings.creatorAndFirstBuyers" /></h2>
      {failed ? (
        <p className="mt-2 text-sm text-mute"><T k="CreatorHoldings.couldnTReadThisFrom" /></p>
      ) : (
        <dl className="mt-1.5 divide-y divide-white/[0.06] text-[13px]" aria-busy={!data}>
          <Row term={tx("Creator holds now")}>
            {data ? (
              <span data-testid="creator-holds-now"><T k="CreatorHoldings.ofSupply" vars={{ v0: fmtTokens(data.currentBalance), v1: symbol, v2: fmtShare(data.currentShareBps) }} parts={{ t0: <span className="tabular text-ink">{fmtTokens(data.currentBalance)} {symbol}</span> }} /></span>
            ) : (
              tx(en.LaunchApp.loading)
            )}
            {change ? <span className="mt-0.5 block text-mute">{tx(change)}</span> : null}
          </Row>
          <Row term={tx("Creator bought at launch")}>
            {data ? (
              <span data-testid="creator-launch-buy">
                {data.boughtAtLaunch ? (
                  <><T k="CreatorHoldings.for" vars={{ v0: fmtTokens(data.launchBuyTokens), v1: symbol, v2: fmtShare(data.launchBuyShareBps), v3: fmtPaid(data.launchBuyPaid, quoteDecimals), v4: quoteSymbol, v5: explorer && data.launchTxHash ? (
                      <>
                        {", "}
                        <a className="text-cobalt hover:underline" href={explorer + "/tx/" + data.launchTxHash} target="_blank" rel="noopener noreferrer">
                          launch transaction
                        </a>
                      </>
                    ) : null }} parts={{ t0: <span className="tabular text-ink">{fmtTokens(data.launchBuyTokens)} {symbol}</span> }} /></>
                ) : data.boughtAtLaunch === null ? (
                  tx(en.CreatorHoldings.unknownTheLaunchTransactionCould)
                ) : (
                  <span className="text-ink"><T k="CreatorHoldings.nothing" /></span>
                )}
              </span>
            ) : (
              tx(en.LaunchApp.loading)
            )}
          </Row>
          {early ? (
            <Row term={tx(`Others who bought in the first ${early.blocks} blocks`)}>
              <span data-testid="early-buyers">
                {early.wallets === 0 ? (
                  <span className="text-ink"><T k="CreatorHoldings.nobody" /></span>
                ) : (
                  <><T k="CreatorHoldings.ofSupplyBuyingThisFast" vars={{ v0: early.wallets, v1: early.wallets === 1 ? "wallet" : "wallets", v2: fmtShare(early.shareBps) }} parts={{ t0: <span className="tabular text-ink">{early.wallets} {early.wallets === 1 ? "wallet" : "wallets"}</span> }} /></>
                )}
              </span>
            </Row>
          ) : null}
        </dl>
      )}
    </section>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  const { tx } = useLocale();
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-2 sm:grid-cols-[210px_minmax(0,1fr)]">
      <dt className="text-mute">{tx(term)}</dt>
      <dd className="text-mute">{children}</dd>
    </div>
  );
}
