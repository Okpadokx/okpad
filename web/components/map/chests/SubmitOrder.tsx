"use client";

import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { LongField, PanelHead, Row, Send } from "@/components/map/chests/parts";
import { untilText } from "@/components/map/chests/SignOrder";
import { useChestAction } from "@/components/map/chests/useChestAction";
import { tileName } from "@/lib/burnMap";
import { BURN_MAP_COMMAND_ADDRESS, BURN_MAP_EXAMPLE } from "@/lib/burnMapConfig";
import { readForOrder } from "@/lib/chestActions";
import { formatTokens } from "@/lib/format";
import { floorUnits } from "@/lib/tradeChecks";
import { orderFromText, orderProblem, type ChestInfo } from "@/lib/chestOrder";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

const REFRESH_MS = 10_000;
const NOT_SIGNED = "This order was changed or damaged, so its signature doesn't fit. Ask for it again.";
type Check = { text: string; chest: ChestInfo | null; problem: string | null; unread?: boolean };

/** Anyone can submit an order they were given. Everything is checked here before a wallet opens. */
export function SubmitOrder({ start, onClose, onDone }: { start: string; onClose: () => void; onDone: (chest: number) => void }) {
  const { t } = useLocale();
  const [text, setText] = useState(start);
  const order = useMemo(() => orderFromText(text), [text]);
  const [check, setCheck] = useState<Check | null>(null);
  const [tick, setTick] = useState(0);
  const [done, setDone] = useState("");
  const now = check?.text === text ? check : null;
  const coin = now?.chest?.coin;
  const action = useChestAction({ kind: "submit", symbol: coin?.symbol, onDone: () => { setDone(text); onDone(Number(order!.chest)); } });

  useEffect(() => setText(start), [start]);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!order || done === text) return;
    let gone = false;
    const say = (row: Omit<Check, "text">) => !gone && setCheck({ text, ...row });
    void (async () => {
      try {
        if (!(await import("@/lib/commanderKey")).verifyOrder(order)) return say({ chest: null, problem: NOT_SIGNED });
        if (BURN_MAP_EXAMPLE) return say({ chest: null, problem: "This is example data, so no order can run here." });
        if (order.contract.toLowerCase() !== BURN_MAP_COMMAND_ADDRESS?.toLowerCase()) return say({ chest: null, problem: "This order was signed for another contract, so it can't run here." });
        const [answer, live] = await Promise.all([fetch(`/api/map/chests?id=${order.chest}`, { signal: AbortSignal.timeout(12_000) }), readForOrder(order.chest, order.tile)]);
        if (answer.status === 404) return say({ chest: null, problem: "There is no war chest with this number." });
        if (!answer.ok) throw new Error("War chest unavailable");
        const { chest } = (await answer.json()) as { chest: ChestInfo };
        say({ chest, problem: chest.coin.address ? orderProblem(order, { contract: BURN_MAP_COMMAND_ADDRESS, ...live }) : "OKPad doesn't list this war chest's coin, so its orders can't be submitted here." });
      } catch {
        // A failed refresh keeps the last good answer on the screen. The contract checks everything again anyway.
        if (!gone) setCheck((last) => (last?.text === text && !last.unread ? last : { text, chest: null, problem: null, unread: true }));
      }
    })();
    return () => {
      gone = true;
    };
  }, [order, text, tick, done]);

  const unreadable = text.trim() !== "" && !order ? "This is not a complete order. Copy all of it, or open the file you were sent." : null;
  const ran = done === text && text !== "";
  return (
    <section aria-label={t("Submit an order")} data-testid="submit-order">
      <PanelHead title={t("Submit an order")} onClose={onClose}>
        <T>Paste an order that a commander signed. You pay the network fee, and the war chest pays for the tile.</T>
      </PanelHead>
      <form
        noValidate
        className="mt-4 border-t border-line"
        onSubmit={(event) => {
          event.preventDefault();
          if (!order) return action.fail(unreadable ?? "Paste an order or its link first.");
          if (ran) return action.fail("This order already ran.");
          void action.run(async () => {
            if (!now || now.unread) return "Wait a moment until the order is checked.";
            if (now.problem || !coin?.address) return now.problem ?? "This war chest's coin can't be read.";
            const problem = orderProblem(order, { contract: BURN_MAP_COMMAND_ADDRESS, ...(await readForOrder(order.chest, order.tile)) });
            return problem ?? { kind: "submit", order, coin: coin.address as Address };
          }, (did) => `${tileName(order.tile)} is taken for ${coin?.symbol ?? "the coin"}.${did.burned !== null ? ` ${formatTokens(did.burned)} ${coin?.symbol ?? "coins"} burned.` : ""}`);
        }}
      >
        <LongField id="order-text" label={t("Order or link")} value={text} onChange={(value) => { setText(value); action.clear(); }} problem={unreadable} />
        {order ? (
          <dl className="mt-3 grid gap-1.5 text-[13px]" data-testid="order-summary">
            <Row term={t("Takes tile")} strong>{tileName(order.tile)}</Row>
            <Row term={t("For")}>{coin ? (coin.address ? coin.name : t("an unlisted coin")) : "-"}</Row>
            <Row term={t("War chest")}>{order.chest.toString()}</Row>
            <Row term={t("Spends from the war chest")}>{floorUnits(order.spend, 18)} OKB</Row>
            <Row term={t("Burns at least")}>{formatTokens(order.minCoinsOut)} {coin?.symbol ?? "coins"}</Row>
            <Row term={t("Valid until")}>{untilText(order.deadline)}</Row>
          </dl>
        ) : null}
        {order && !ran ? (
          <p className={`mt-3 text-[13px] leading-relaxed ${now?.problem ? "text-sell" : "text-mute"}`} role="status" data-testid="order-check">
            {!now ? t("Checking the order…") : now.unread ? t("X Layer can't be read right now, so the order can't be checked. This page keeps trying.") : now.problem ?? t("The signature is good and the order can run right now. Someone can still take the tile before you.")}
          </p>
        ) : null}
        <Send action={action} idle={order ? t`Submit and take ${tileName(order.tile)}` : t("Submit order")} testId="order-submit" />
      </form>
    </section>
  );
}
