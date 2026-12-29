"use client";

import { useEffect, useState } from "react";
import { formatUnits } from "viem";

type Holdings = {
  boughtAtLaunch: boolean | null;
  launchBuyTokens: string;
  launchBuyPaid: string;
  launchTxHash: string | null;
  currentBalance: string;
  currentShareBps: number;
  launchBuyShareBps: number;
};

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

function fmtShare(bpsValue: number): string {
  if (bpsValue > 0 && bpsValue < 0.01) return "<0.01%";
  return bpsValue.toFixed(2) + "%";
}

/** Shows how much the creator bought in the launch transaction and how much the creator holds now. */
export function CreatorHoldings({
  tokenAddress,
  quoteSymbol,
  quoteDecimals,
  explorer,
  chainKey = "mainnet",
}: {
  tokenAddress: string;
  quoteSymbol: string;
  quoteDecimals: number;
  explorer?: string;
  chainKey?: string;
}) {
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

  return (
    <section className="mt-3 border-t border-white/[0.06] pt-3 text-sm" data-testid="creator-holdings">
      <h2 className="text-xs font-medium uppercase tracking-wide text-mute">Creator holdings</h2>
      {failed ? (
        <p className="mt-1 text-mute">Could not read the creator's launch buy right now.</p>
      ) : !data ? (
        <p className="mt-1 text-mute">Loading creator holdings…</p>
      ) : (
        <dl className="mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-mute">Bought at launch</dt>
            <dd className="tabular text-ink" data-testid="creator-launch-buy">
              {data.boughtAtLaunch ? (
                <>
                  {fmtTokens(data.launchBuyTokens)} tokens ({fmtShare(data.launchBuyShareBps)} of supply) for{" "}
                  {fmtPaid(data.launchBuyPaid, quoteDecimals)} {quoteSymbol}
                  {explorer && data.launchTxHash ? (
                    <>
                      {" "}
                      <a
                        className="text-cobalt hover:underline"
                        href={explorer + "/tx/" + data.launchTxHash}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        launch tx
                      </a>
                    </>
                  ) : null}
                </>
              ) : data.boughtAtLaunch === null ? (
                "Unknown. The launch transaction could not be read."
              ) : (
                "Nothing"
              )}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-mute">Holds now</dt>
            <dd className="tabular text-ink" data-testid="creator-holds-now">
              {fmtTokens(data.currentBalance)} tokens ({fmtShare(data.currentShareBps)} of supply)
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
