"use client";

import { useRef, useState } from "react";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { TokenLabel } from "@/components/earn/TokenLabel";
import { ghostButton, primaryButton, sectionTitle } from "@/components/earn/styles";
import type { ChainKey } from "@/lib/chains";
import { sumByAsset, totalUsd } from "@/lib/earnings";
import { claimWalletDividends, type DividendRead, type DividendRow } from "@/lib/earningsReads";
import { plainActionError } from "@/lib/formErrors";
import { formatQuote, formatTokens, formatUsdVolume } from "@/lib/format";
import { assertSelectedChain } from "@/lib/wallet";

/** Rewards of the connected wallet from every coin that pays its holders. Each coin has its own contract, so each claim is one confirmation. */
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
  const wallet = useWalletSession();
  const [note, setNote] = useState<ActionNote>(null);
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const rows = data?.rows ?? [];
  const ready = rows.filter((row) => row.amount > 0n);
  const waiting = sumByAsset(rows);
  const usd = waiting.length > 0 ? totalUsd(waiting, usdPrices) : null;

  async function claim(list: readonly DividendRow[]) {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) {
      wallet.openLogin();
      setNote({ tone: "error", message: "Connect a wallet to claim your rewards." });
      return;
    }
    if (lock.current || list.length === 0) return;
    lock.current = true;
    let claimed = 0;
    try {
      for (const row of list) {
        setBusy(row.token.address);
        const message = list.length > 1 ? `Confirm claim ${claimed + 1} of ${list.length} in your wallet: ${row.token.symbol}.` : `Confirm the ${row.token.symbol} claim in your wallet.`;
        setNote({ tone: "info", message });
        await assertSelectedChain(wallet.provider, chainKey);
        await claimWalletDividends({ chainKey, walletClient: wallet.walletClient, account: wallet.account, pool: row.pool, onConfirm: (detail) => setNote({ tone: "info", message, detail }) });
        claimed += 1;
      }
      setNote({ tone: "success", message: claimed === 1 ? `Your ${list[0]!.token.symbol} rewards were sent to your wallet.` : `Your rewards from ${claimed} coins were sent to your wallet.` });
    } catch (err) {
      const reason = plainActionError(err, "The claim failed. Try again.");
      // The ones before it went through, so the reason alone would sound as if nothing was sent.
      setNote({ tone: "error", message: claimed > 0 ? `Your rewards from ${claimed} of ${list.length} coins were sent to your wallet. For the next one: ${reason}` : reason });
    } finally {
      lock.current = false;
      setBusy("");
    }
    if (claimed > 0) onClaimed();
  }

  return (
    <section aria-labelledby="earn-dividends" data-testid="earn-dividends">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id="earn-dividends" className={sectionTitle}>Holder rewards</h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-mute">
            Some coins share their trading fees with everyone who holds them. The money is sent to you automatically, or you can claim it here.
          </p>
          {ready.length > 0 ? (
            <p className="tabular mt-2 text-xl font-semibold text-ink" data-testid="rewards-total">
              {waiting.map((row) => `${formatQuote(row.amount, row.decimals)} ${row.symbol}`).join(" + ")}
              {usd !== null && usd > 0 ? <span className="text-sm font-normal text-mute"> {formatUsdVolume(usd)}</span> : null}
            </p>
          ) : null}
        </div>
        {ready.length > 1 ? (
          <button type="button" data-testid="rewards-claim-all" className={primaryButton + " w-full sm:w-auto"} disabled={busy !== ""} aria-busy={busy !== ""} onClick={() => void claim(ready)}>
            {busy !== "" ? "Claiming…" : "Claim all"}
          </button>
        ) : null}
      </div>
      {ready.length > 1 ? <p className="mt-2 text-xs text-mute">Your wallet asks once for each coin.</p> : null}
      <ActionFeedback note={note} testId="dividends-feedback" />
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-ink">
          {data === null ? "Checking the coins you hold…" : data.failed ? "Your rewards could not be loaded. Try again in a moment." : "You don't hold a coin that pays its holders."}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/[0.06] border-t border-line">
          {rows.map((row) => (
            <li key={row.token.address} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <TokenLabel token={row.token}>{row.balance > 0n ? `You hold ${formatTokens(row.balance, 0)}` : "You don't hold it any more"}</TokenLabel>
              <div className="ml-auto flex items-center gap-4">
                {row.amount > 0n ? (
                  <>
                    <span className="tabular text-right text-sm font-semibold text-ink">
                      {formatQuote(row.amount, row.decimals)} {row.symbol}
                    </span>
                    <button
                      type="button"
                      className={ready.length === 1 ? primaryButton : ghostButton}
                      disabled={busy !== ""}
                      aria-busy={busy === row.token.address}
                      aria-label={`Claim ${row.token.symbol} rewards`}
                      onClick={() => void claim([row])}
                    >
                      {busy === row.token.address ? "Claiming…" : "Claim"}
                    </button>
                  </>
                ) : (
                  <span className="text-sm text-mute">Nothing to claim yet</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data?.failed && rows.length > 0 ? <p className="mt-2 text-[13px] text-sell">Some coins could not be loaded, so there may be more.</p> : null}
    </section>
  );
}
