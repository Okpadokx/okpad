"use client";

import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  return `Has sold or moved ${now === 0n ? "all" : `${pct < 0.1 ? "less than 0.1" : pct}%`} of the launch buy.`;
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
  const { t } = useLocale();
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
      <h2 id="creator-heading" className="font-display text-sm font-semibold text-ink">
        <T>Creator and first buyers</T>
      </h2>
      {failed ? (
        <p className="mt-2 text-sm text-mute"><T>Couldn&apos;t read this from X Layer right now. Reload the page to try again.</T></p>
      ) : (
        <dl className="mt-1.5 divide-y divide-white/[0.06] text-[13px]" aria-busy={!data}>
          <Row term={t("Creator holds now")}>
            {data ? (
              <span data-testid="creator-holds-now">
                <T><span className="tabular text-ink">
                  {v(fmtTokens(data.currentBalance))} {v(symbol)}
                </span>{" "}
                ({v(fmtShare(data.currentShareBps))} of supply)</T>
              </span>
            ) : (
              t("Loading…")
            )}
            {change ? <span className="mt-0.5 block text-mute">{change}</span> : null}
          </Row>
          <Row term={t("Creator bought at launch")}>
            {data ? (
              <span data-testid="creator-launch-buy">
                {data.boughtAtLaunch ? (
                  <>
                    <T><span className="tabular text-ink">
                      {v(fmtTokens(data.launchBuyTokens))} {v(symbol)}
                    </span>{" "}
                    ({v(fmtShare(data.launchBuyShareBps))}) for {v(fmtPaid(data.launchBuyPaid, quoteDecimals))} {v(quoteSymbol)}
                    {v(explorer && data.launchTxHash ? (
                      <>
                        {", "}
                        <a className="text-cobalt hover:underline" href={explorer + "/tx/" + data.launchTxHash} target="_blank" rel="noopener noreferrer">
                          <T>launch transaction</T>
                        </a>
                      </>
                    ) : null)}</T>
                  </>
                ) : data.boughtAtLaunch === null ? (
                  t("Unknown. The launch transaction could not be read.")
                ) : (
                  <span className="text-ink"><T>Nothing</T></span>
                )}
              </span>
            ) : (
              t("Loading…")
            )}
          </Row>
          {early ? (
            <Row term={t`Others who bought in the first ${early.blocks} blocks`}>
              <span data-testid="early-buyers">
                {early.wallets === 0 ? (
                  <span className="text-ink"><T>Nobody</T></span>
                ) : (
                  <>
                    <T><span className="tabular text-ink">
                      {v(early.wallets)} {early.wallets === 1 ? "wallet" : "wallets"}
                    </span>
                    , {v(fmtShare(early.shareBps))} of supply. Buying this fast is often done by bots.</T>
                  </>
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
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-2 sm:grid-cols-[210px_minmax(0,1fr)]">
      <dt className="text-mute">{term}</dt>
      <dd className="text-mute">{children}</dd>
    </div>
  );
}
