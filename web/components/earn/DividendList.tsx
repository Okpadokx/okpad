"use client";

import { useRef, useState } from "react";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { ghostButton, sectionTitle } from "@/components/earn/styles";
import type { ChainKey } from "@/lib/chains";
import { sumByAsset, totalUsd } from "@/lib/earnings";
import { claimWalletDividends, type DividendRead, type DividendRow } from "@/lib/earningsReads";
import { plainActionError } from "@/lib/formErrors";
import { formatQuote, formatTokens, formatUsdVolume } from "@/lib/format";
import { assertSelectedChain } from "@/lib/wallet";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Holder dividends of the connected wallet, one claim per token because each token has its own pool. */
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
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const [note, setNote] = useState<ActionNote>(null);
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const rows = data?.rows ?? [];
  const waiting = sumByAsset(rows);
  const usd = waiting.length > 0 ? totalUsd(waiting, usdPrices) : null;

  async function claim(row: DividendRow) {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      wallet.openLogin();
      setNote({ tone: "error", message: en.earn_DividendList.connectAWalletToClaim });
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(row.token.address);
    setNote({ tone: "info", message: `Confirm the ${row.token.symbol} claim in your wallet.` });
    try {
      await assertSelectedChain(wallet.provider, chainKey);
      await claimWalletDividends({ chainKey, walletClient: wallet.walletClient, account: wallet.account, pool: row.pool, onConfirm: (detail) => setNote({ tone: "info", message: `Confirm the ${row.token.symbol} claim in your wallet.`, detail }) });
      setNote({ tone: "success", message: `${row.token.symbol} dividends sent to your wallet.` });
      onClaimed();
    } catch (err) {
      setNote({ tone: "error", message: plainActionError(err, "The holder dividends transaction failed. Try again.") });
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  return (
    <section aria-labelledby="earn-dividends" data-testid="earn-dividends">
      <h2 id="earn-dividends" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}><T k="earn_DividendList.holderDividends" vars={{ v0: usd !== null && usd > 0 ? <span className="tabular text-xs font-normal text-mute">{formatUsdVolume(usd)} to claim</span> : null }} /></h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-mute"><T k="earn_DividendList.someTokensShareTheirTrading" /></p>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-ink">
          {data === null ? tx(en.earn_DividendList.checkingTheTokensYouHold) : data.failed ? tx(en.earn_DividendList.yourDividendsCouldNotBe) : tx(en.earn_DividendList.youDonTHoldA)}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/[0.06] border-t border-line">
          {rows.map((row) => (
            <li key={row.token.address} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <TokenLabel token={row.token}><T k="earn_DividendList.youHold" vars={{ v0: formatTokens(row.balance, 0) }} /></TokenLabel>
              <div className="ml-auto flex items-center gap-4">
                {row.amount > 0n ? (
                  <>
                    <span className="tabular text-right text-sm font-semibold text-ink">
                      {formatQuote(row.amount, row.decimals)} {row.symbol}
                    </span>
                    <button
                      type="button"
                      className={ghostButton}
                      disabled={busy !== ""}
                      aria-busy={busy === row.token.address}
                      aria-label={tx(`Claim ${row.token.symbol} dividends`)}
                      onClick={() => void claim(row)}
                    >
                      {busy === row.token.address ? tx(en.earn_DividendList.claiming) : tx(en.ReferralsPanel.claim)}
                    </button>
                  </>
                ) : (
                  <span className="text-sm text-mute"><T k="earn_DividendList.nothingToClaimYet" /></span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data?.failed && rows.length > 0 ? <p className="mt-2 text-[13px] text-sell"><T k="earn_DividendList.someTokensCouldNotBe" /></p> : null}
      <ActionFeedback note={note} testId="dividends-feedback" />
    </section>
  );
}
