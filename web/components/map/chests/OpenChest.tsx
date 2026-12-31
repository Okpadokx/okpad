"use client";

import { useState } from "react";
import type { Address } from "viem";
import { CoinPicker } from "@/components/map/CoinPicker";
import { MapPicture } from "@/components/map/MapPicture";
import { usePicks } from "@/components/map/usePicks";
import { KeySetup, type ChosenKey } from "@/components/map/chests/KeySetup";
import { Field, mainButton, PanelHead, Send, textLink, youHave } from "@/components/map/chests/parts";
import { useChestAction } from "@/components/map/chests/useChestAction";
import { TradeFeedbackBanner } from "@/components/TradeFeedbackBanner";
import { MIN_PRICE } from "@/lib/burnMap";
import { CHAINS } from "@/lib/chains";
import { useWalletSession } from "@/components/WalletSession";
import { readAmount } from "@/lib/tradeChecks";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

export const LIMIT_HINT = "The most a stolen key could spend at once. A free tile costs 0.005 OKB.";

/** Reads a limit per order: enough for a free tile, or one sentence that says what to change. */
export function readLimit(raw: string): { value: bigint } | { message: string } {
  const read = readAmount(raw, "buy", 18, "OKB");
  if (!read.ok) return { message: read.message.replace("Enter how much OKB you want to spend.", "Enter the most one order can spend.") };
  return read.value < MIN_PRICE ? { message: "Enter at least 0.005 OKB, the price of a free tile." } : { value: read.value };
}

export function OpenChest({ coins, startCoin, onClose, onOpened, onShow }: { coins: Parameters<typeof usePicks>[2]; startCoin: string | null; onClose: () => void; onOpened: () => void; onShow: (id: number) => void }) {
  const { t } = useLocale();
  const { account } = useWalletSession();
  const picks = usePicks(true, account, coins);
  const [picked, setPicked] = useState(startCoin);
  const coin = picks.rows.find((row) => row.address.toLowerCase() === picked) ?? null;
  const [key, setKey] = useState<ChosenKey | null>(null);
  const [limit, setLimit] = useState("0.01");
  const [amount, setAmount] = useState("");
  const [done, setDone] = useState<{ id: number | null } | null>(null);
  const action = useChestAction({
    kind: "open", symbol: coin?.symbol,
    onDone: (_, got) => {
      void key?.keep();
      setDone({ id: got.chest === null ? null : Number(got.chest) });
      onOpened();
    },
  });
  if (done) {
    return (
      <section aria-label={t("War chest opened")} data-testid="chest-opened">
        <PanelHead title={done.id === null ? t("Your war chest is open") : t`War chest ${done.id} is open`} onClose={onClose}>
          <T>It is listed under &quot;Opened by you&quot; when your wallet is connected.{done.id === null ? "" : " Note its number."}</T>
        </PanelHead>
        <TradeFeedbackBanner feedback={action.feedback} explorer={CHAINS.mainnet.explorer} />
        {done.id === null ? null : (
          <button type="button" className={mainButton} onClick={() => onShow(done.id!)}>
            <T>Show war chest {v(done.id)}</T>
          </button>
        )}
      </section>
    );
  }
  const limitRead = readLimit(limit);
  const amountRead = amount.trim() ? readAmount(amount, "buy", 18, "OKB") : null;
  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    action.clear();
  };

  return (
    <section aria-label={t("Open a war chest")} data-testid="open-chest">
      <PanelHead title={t("Open a war chest")} onClose={onClose}>
        <T>Your wallet is the only one that can withdraw from it.</T>
      </PanelHead>
      <form
        noValidate
        className="mt-4 border-t border-line pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!coin) return action.fail("Choose the coin this war chest plays for.");
          if (!key) return action.fail("Create a commander key, or paste one.");
          if (!key.ready) return action.fail("Save the new key first, then tick the box.");
          if ("message" in limitRead) return action.fail(limitRead.message);
          if (amountRead && !amountRead.ok && !/^0*[.,]?0*$/.test(amount.trim())) return action.fail(amountRead.message);
          const value = amountRead?.ok ? amountRead.value : 0n;
          void action.run(
            () => ({ kind: "open", coin: coin.address as Address, symbol: coin.symbol, publicKey: key.publicKey, keyHash: key.keyHash, maxPerTile: limitRead.value, value }),
            () => "It is open, and its commander can sign orders from now on.",
          );
        }}
      >
        <p className="text-[13px] text-mute"><T>Coin</T></p>
        {coin ? (
          <div className="mt-1 flex items-center gap-3">
            <MapPicture coin={coin} className="w-7 shrink-0" />
            <p className="min-w-0 flex-1 truncate text-sm font-medium">
              {coin.name} <span className="text-mute">{coin.symbol}</span>
            </p>
            <button type="button" className={textLink} onClick={() => setPicked(null)}>
              <T>Change</T>
            </button>
          </div>
        ) : (
          <CoinPicker list={picks} account={account} onPick={setPicked} />
        )}
        <KeySetup about={t`War chest for ${coin?.symbol ?? "a coin"}, made ${new Date().toISOString().slice(0, 10)}`} onChange={(next) => { setKey(next); action.clear(); }} />
        <Field id="open-limit" label={t("Most one order can spend")} unit="OKB" value={limit} onChange={change(setLimit)} problem={limit.trim() && "message" in limitRead ? limitRead.message : null} note={LIMIT_HINT} />
        <Field id="open-amount" label={t("OKB to put in")} unit="OKB" placeholder="0" aside={youHave(action.okb)} value={amount} onChange={change(setAmount)} note={t("Optional. You can add OKB later. Keep it small.")} />
        <Send action={action} idle={amountRead?.ok ? t`Open with ${amountRead.text} OKB` : t("Open war chest")} testId="open-submit" />
      </form>
    </section>
  );
}
