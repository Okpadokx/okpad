"use client";

import { useState } from "react";
import { AddressLink } from "@/components/AddressLink";
import { CommanderForm, FundForm, WithdrawForm } from "@/components/map/chests/ChestForms";
import { PanelHead, textLink } from "@/components/map/chests/parts";
import { SignOrder } from "@/components/map/chests/SignOrder";
import { MapPicture } from "@/components/map/MapPicture";
import { useWalletSession } from "@/components/WalletSession";
import { MIN_PRICE } from "@/lib/burnMap";
import { floorUnits } from "@/lib/tradeChecks";
import { keyName, type ChestInfo, type SignedOrder } from "@/lib/chestOrder";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

type Way = "sign" | "fund" | "withdraw" | "commander";

/** One war chest: what is in it, who can take it out, and what you can do. */
export function ChestPanel({ chest, onClose, onChanged, onSubmitOrder }: { chest: ChestInfo; onClose: () => void; onChanged: () => void; onSubmitOrder: (order: SignedOrder) => void }) {
  const { t } = useLocale();
  const [way, setWay] = useState<Way | null>(null);
  const { account } = useWalletSession();
  const { coin } = chest;
  const mine = account?.toLowerCase() === chest.opener.toLowerCase();
  const balance = BigInt(chest.balance);
  const limit = BigInt(chest.maxPerTile);
  const ways: [Way, string][] = [
    ...(coin.address ? ([["sign", "Sign an order"], ["fund", "Add OKB"]] as [Way, string][]) : []),
    ...(mine ? ([["withdraw", "Withdraw"], ["commander", "Change commander"]] as [Way, string][]) : []),
  ];
  return (
    <section aria-label={t`War chest ${chest.id}`} data-testid="chest-panel">
      <div className="flex gap-3">
        <MapPicture coin={coin} className="mt-0.5 h-9 w-9 shrink-0" />
        <div className="min-w-0 flex-1">
          <PanelHead title={t`War chest ${chest.id}`} onClose={onClose}>
            <T>For{" "}
            {v(coin.address ? (
              <a href={`/token/${coin.address}`} className="font-medium text-ink underline underline-offset-4">
                {coin.name}
              </a>
            ) : (
              t("an unlisted coin")
            ))}
            . Opened by {v(mine ? "you" : <AddressLink address={chest.opener} className="tabular text-ink hover:underline" />)}.</T>
          </PanelHead>
        </div>
      </div>
      {coin.warning ? <p className="mt-1 text-[13px] text-sell">{coin.warning}</p> : null}
      <div className="mt-4 border-t border-line pt-3">
        <p className="text-[13px] text-mute"><T>In the war chest</T></p>
        <p className="tabular mt-0.5 text-[28px] font-semibold leading-none tracking-tight" data-testid="chest-balance">
          {floorUnits(balance, 18, 5)} <span className="text-base font-medium text-mute">OKB</span>
        </p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-mute">
          <T>{v(limit < MIN_PRICE ? t("Its limit per order is below the price of a free tile, so no order can run.") : t`Up to ${floorUnits(limit, 18)} OKB per order.`)} Commander key {v(keyName(chest.keyHash))}.</T>
        </p>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5" role="group" aria-label={t("What to do")}>
        {ways.map(([name, words]) => (
          <button key={name} type="button" aria-pressed={way === name} className={`${textLink} ${way === name ? "text-ink" : ""}`} onClick={() => setWay(way === name ? null : name)}>
            {words}
          </button>
        ))}
      </div>
      {way === "sign" ? <SignOrder chest={chest} onSubmitNow={onSubmitOrder} /> : null}
      {way === "fund" ? <FundForm chest={chest} onDone={onChanged} /> : null}
      {way === "withdraw" && mine ? <WithdrawForm chest={chest} onDone={onChanged} /> : null}
      {way === "commander" && mine ? <CommanderForm chest={chest} onDone={onChanged} /> : null}
      {way === null ? <p className="mt-2 text-[13px] leading-relaxed text-mute">{mine ? t("Only your wallet can withdraw from it or change its commander.") : t("Its opener can withdraw everything at any time, including OKB that others added.")}</p> : null}
    </section>
  );
}
