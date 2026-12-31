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
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  const { t } = useLocale();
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
      setNote({ tone: "error", message: "Connect a wallet to claim holder dividends." });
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
      <h2 id="earn-dividends" className={sectionTitle + " flex flex-wrap items-baseline justify-between gap-x-3"}>
        <T>Holder dividends
        {v(usd !== null && usd > 0 ? <span className="tabular text-xs font-normal text-mute"><T>{v(formatUsdVolume(usd))} to claim</T></span> : null)}</T>
      </h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-mute">
        <T>Some tokens share their trading fees with everyone who holds them. Payouts are sent to you automatically, or claim them here first.</T>
      </p>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-ink">
          {data === null ? t("Checking the tokens you hold…") : data.failed ? t("Your dividends could not be read. Try again in a moment.") : t("You don't hold a token that pays its holders.")}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/[0.06] border-t border-line">
          {rows.map((row) => (
            <li key={row.token.address} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <TokenLabel token={row.token}><T>You hold {v(formatTokens(row.balance, 0))}</T></TokenLabel>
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
                      aria-label={t`Claim ${row.token.symbol} dividends`}
                      onClick={() => void claim(row)}
                    >
                      {busy === row.token.address ? t("Claiming…") : t("Claim")}
                    </button>
                  </>
                ) : (
                  <span className="text-sm text-mute"><T>Nothing to claim yet</T></span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data?.failed && rows.length > 0 ? <p className="mt-2 text-[13px] text-sell"><T>Some tokens could not be read, so there may be more.</T></p> : null}
      <ActionFeedback note={note} testId="dividends-feedback" />
    </section>
  );
}
