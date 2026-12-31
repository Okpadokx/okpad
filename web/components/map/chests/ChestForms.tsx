"use client";

import { useState } from "react";
import type { Address } from "viem";
import { KeySetup, type ChosenKey } from "@/components/map/chests/KeySetup";
import { LIMIT_HINT, readLimit } from "@/components/map/chests/OpenChest";
import { Field, Send, textLink, Tick, youHave } from "@/components/map/chests/parts";
import { useChestAction } from "@/components/map/chests/useChestAction";
import { pillAddr } from "@/lib/format";
import { floorUnits, readAmount } from "@/lib/tradeChecks";
import type { ChestInfo } from "@/lib/chestOrder";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

type Props = { chest: ChestInfo; onDone: () => void };

export function FundForm({ chest, onDone }: Props) {
  const { t } = useLocale();
  const [amount, setAmount] = useState("");
  const [trusts, setTrusts] = useState(false);
  const action = useChestAction({ kind: "fund", symbol: chest.coin.symbol, onDone: () => { setAmount(""); onDone(); } });
  const read = readAmount(amount, "buy", 18, "OKB");
  const own = action.account?.toLowerCase() === chest.opener.toLowerCase();
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!read.ok) return action.fail(read.message.replace("want to spend", "want to add"));
        if (!own && !trusts) return action.fail("Tick the box if you trust the wallet that opened this war chest.");
        void action.run(
          () => ({ kind: "fund", chest: BigInt(chest.id), coin: chest.coin.address as Address, opener: chest.opener as Address, value: read.value }),
          () => `${read.text} OKB added to war chest ${chest.id}.`,
        );
      }}
    >
      <Field id="fund-amount" label={t("OKB to add")} unit="OKB" aside={youHave(action.okb)} value={amount} onChange={(value) => { setAmount(value); action.clear(); }} problem={amount.trim() && !read.ok ? read.message : null} />
      {own ? null : (
        <Tick checked={trusts} onChange={setTrusts}>
          <T>I trust {v(pillAddr(chest.opener))}. That wallet can withdraw everything in here, including what I add. I can&apos;t take it back.</T>
        </Tick>
      )}
      <Send action={action} idle={read.ok ? t`Add ${read.text} OKB` : t("Add OKB")} testId="fund-submit" />
    </form>
  );
}

export function WithdrawForm({ chest, onDone }: Props) {
  const { t } = useLocale();
  const balance = BigInt(chest.balance);
  const [amount, setAmount] = useState("");
  const [all, setAll] = useState(false);
  const action = useChestAction({ kind: "withdraw", symbol: chest.coin.symbol, onDone: () => { setAmount(""); setAll(false); onDone(); } });
  const read = readAmount(amount, "buy", 18, "OKB");
  // "All" is the exact balance, also when it has more digits than the field shows.
  const value = all ? balance : read.ok ? read.value : 0n;
  const tooMuch = value > balance ? `This war chest holds ${floorUnits(balance, 18)} OKB.` : null;
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (balance === 0n) return action.fail("This war chest is empty.");
        if (!all && !read.ok) return action.fail(read.message.replace("want to spend", "want to withdraw"));
        if (tooMuch) return action.fail(tooMuch);
        void action.run(
          () => ({ kind: "withdraw", chest: BigInt(chest.id), amount: value }),
          () => `${floorUnits(value, 18)} OKB is back in your wallet.`,
        );
      }}
    >
      <Field id="withdraw-amount" label={t("OKB to withdraw")} unit="OKB" value={amount} onChange={(next) => { setAmount(next); setAll(false); action.clear(); }} problem={amount.trim() && !all && !read.ok ? read.message : tooMuch} />
      <button type="button" className={textLink} onClick={() => { setAmount(floorUnits(balance, 18)); setAll(true); action.clear(); }}>
        <T>Everything, {v(floorUnits(balance, 18))} OKB</T>
      </button>
      <Send action={action} idle={value > 0n && !tooMuch ? t`Withdraw ${floorUnits(value, 18)} OKB` : t("Withdraw")} testId="withdraw-submit" />
    </form>
  );
}

export function CommanderForm({ chest, onDone }: Props) {
  const { t } = useLocale();
  const [key, setKey] = useState<ChosenKey | null>(null);
  const [limit, setLimit] = useState(floorUnits(BigInt(chest.maxPerTile), 18));
  const action = useChestAction({ kind: "commander", symbol: chest.coin.symbol, onDone: () => { void key?.keep(); onDone(); } });
  const read = readLimit(limit);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!key) return action.fail("Create a commander key, or paste one.");
        if (!key.ready) return action.fail("Save the new key first, then tick the box.");
        if ("message" in read) return action.fail(read.message);
        void action.run(
          () => ({ kind: "commander", chest: BigInt(chest.id), publicKey: key.publicKey, keyHash: key.keyHash, maxPerTile: read.value }),
          () => "The commander is changed.",
        );
      }}
    >
      <KeySetup about={t`War chest ${chest.id} for ${chest.coin.symbol || "a coin"}, made ${new Date().toISOString().slice(0, 10)}`} onChange={(next) => { setKey(next); action.clear(); }} />
      <Field id="commander-limit" label={t("Most one order can spend")} unit="OKB" value={limit} onChange={(value) => { setLimit(value); action.clear(); }} problem={limit.trim() && "message" in read ? read.message : null} note={LIMIT_HINT} />
      <p className="mt-3 text-[13px] leading-relaxed text-mute">
        {key?.keyHash === chest.keyHash
          ? t("This is the key the war chest already has. Setting it again cancels only the next order. If the key may be stolen, use a new one.")
          : t("Every order of the old key stops working.")}
      </p>
      <Send action={action} idle={t("Change commander")} testId="commander-submit" />
    </form>
  );
}
