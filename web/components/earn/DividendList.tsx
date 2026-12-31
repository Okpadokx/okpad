"use client";

import { useRef, useState } from "react";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { ghostButton, sectionTitle } from "@/components/earn/styles";
import type { ChainKey } from "@/lib/chains";
import { planDividendClaims } from "@/lib/dividendClaims";
import { sumByAsset, totalUsd } from "@/lib/earnings";
import { claimWalletDividends, type DividendRead } from "@/lib/earningsReads";
import { plainActionError } from "@/lib/formErrors";
import { formatQuote, formatTokens, formatUsdVolume } from "@/lib/format";
import { assertSelectedChain, readAccounts } from "@/lib/wallet";
import { useLocale } from "@/components/LocaleProvider";
import { T } from "@/components/T";

/** One action starts sequential wallet claims, one transaction per pool. */
export function DividendList({
  chainKey,
  data,
  usdPrices,
  onClaimed,
}: {
  chainKey: ChainKey;
  data: DividendRead | null;
  usdPrices: Record<string, number>;
  onClaimed: () => void;
}) {
  const { t, tx } = useLocale();
  const wallet = useWalletSession();
  const [note, setNote] = useState<ActionNote>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const rows = data?.rows ?? [];
  const claims = planDividendClaims(rows);
  const byPool = new Map(rows.map((row) => [row.pool.toLowerCase(), row]));
  const waiting = sumByAsset(rows);
  const usd = waiting.length > 0 ? totalUsd(waiting, usdPrices) : null;

  async function claim() {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      wallet.openLogin();
      setNote({ tone: "error", message: t("earn_DividendList.connectAWalletToClaim") });
      return;
    }
    if (lock.current || claims.length === 0) return;
    const { walletClient, account, provider } = wallet;
    lock.current = true;
    setBusy(true);
    let completed = 0;
    try {
      for (const row of claims) {
        await assertSelectedChain(provider, chainKey);
        const accounts = await readAccounts(provider);
        if (!Array.isArray(accounts) || typeof accounts[0] !== "string" || accounts[0].toLowerCase() !== account.toLowerCase()) {
          throw new Error(t("earn_DividendList.accountChanged"));
        }
        setNote({ tone: "info", message: t("earn_DividendList.confirmClaimProgress", { v0: row.token.symbol, v1: completed + 1, v2: claims.length }) });
        await claimWalletDividends({
          chainKey, walletClient, account, pool: row.pool,
          onConfirm: (detail) => setNote({ tone: "info", message: `Confirm the ${row.token.symbol} claim in your wallet (${completed + 1} of ${claims.length}).`, detail }),
        });
        completed++;
      }
      setNote({ tone: "success", message: t("earn_DividendList.claimedPools", { v0: completed }) });
    } catch (err) {
      const reason = tx(plainActionError(err, "The holder dividends transaction failed. Try again."));
      setNote({ tone: "error", message: completed ? t("earn_DividendList.partialClaim", { v0: completed, v1: claims.length, v2: reason }) : reason });
    } finally {
      lock.current = false;
      setBusy(false);
      if (completed > 0) onClaimed();
    }
  }

  return (
    <section aria-labelledby="earn-dividends" data-testid="earn-dividends">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 id="earn-dividends" className={sectionTitle}><T k="earn_DividendList.holderRewards" /></h2>
        <button type="button" className={ghostButton} disabled={busy || claims.length === 0} aria-busy={busy} onClick={() => void claim()}>
          {busy ? t("earn_DividendList.claiming") : t("earn_DividendList.claimHolderRewards")}
        </button>
      </div>
      <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-mute">
        <T k="earn_DividendList.overview" />
        {usd !== null && usd > 0 ? ` ${t("earn_DividendList.availableToClaim", { v0: formatUsdVolume(usd) })}` : ""}
      </p>
      {!data ? <p className="mt-3 text-sm text-ink">Checking holder rewards…</p> :
        !data.pools?.length ? <p className="mt-3 text-sm text-ink">{data.failed ? t("earn_DividendList.rewardsUnavailable") : t("earn_DividendList.noHolderRewards")}</p> : (
          <ul className="mt-3 divide-y divide-white/[0.06] border-t border-line">
            {data.pools.map((pool) => {
              const walletRow = byPool.get(pool.pool.toLowerCase());
              return (
                <li key={pool.pool} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                  <TokenLabel token={pool.token}>{walletRow ? t("earn_DividendList.youHold", { v0: formatTokens(walletRow.balance, 0) }) : t("earn_DividendList.holderRewardsEnabled")}</TokenLabel>
                  <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-right text-sm">
                    <div>
                      <dt className="text-[13px] text-mute"><T k="earn_DividendList.paidToHolders" /></dt>
                      <dd className="tabular font-semibold text-ink">{pool.paid === null ? t("earn_DividendList.unknown") : `${formatQuote(pool.paid, pool.decimals)} ${pool.symbol}`}</dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-mute"><T k="earn_DividendList.yourClaimableRewards" /></dt>
                      <dd className="tabular font-semibold text-ink">{pool.claimable === null ? t("earn_DividendList.unknown") : `${formatQuote(pool.claimable, pool.decimals)} ${pool.symbol}`}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      {data?.failed && data.pools?.length ? <p className="mt-2 text-[13px] text-sell">Some rewards could not be read, so totals may be incomplete.</p> : null}
      <ActionFeedback note={note} testId="dividends-feedback" />
    </section>
  );
}
