"use client";

import { useEffect, useRef, useState } from "react";
import { CopyButton, Field, LongField, mainButton, Row, saveFile, textLink, Tick } from "@/components/map/chests/parts";
import { readQuote, SLIPPAGE_CHOICES } from "@/components/map/useTakeTile";
import { MIN_PRICE, needsConfirm, priceToPay, tileFromName, tileName } from "@/lib/burnMap";
import { BURN_MAP_COMMAND_ADDRESS, BURN_MAP_EXAMPLE } from "@/lib/burnMapConfig";
import { readForOrder } from "@/lib/chestActions";
import type { CommanderKey } from "@/lib/commanderKey";
import { formatTokens } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";
import { fetchTokenSnapshot } from "@/lib/snapshotClient";
import { computeMinAmountOut } from "@/lib/trade";
import { floorUnits, readAmount } from "@/lib/tradeChecks";
import { keyName, orderProblem, orderToText, type ChestInfo, type SignedOrder } from "@/lib/chestOrder";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

const keyCode = () => import("@/lib/commanderKey");
const MINUTES = [10, 30, 120] as const;
const minutesText = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${minutes / 60} h`);
const REFRESH_MS = 10_000;

export const orderLink = (order: SignedOrder) => `${window.location.origin}/map/chests#order=${orderToText(order)}`;
/** Local time of the person looking, from X Layer's seconds. */
export const untilText = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });

type Live = { tile: number; price: bigint };
type Quote = { key: string; out: bigint; error: string | null };

/** For the commander: fill in an order and sign it here. No wallet, and nothing is sent anywhere. */
export function SignOrder({ chest, onSubmitNow }: { chest: ChestInfo; onSubmitNow: (order: SignedOrder) => void }) {
  const { t } = useLocale();
  const [key, setKey] = useState<CommanderKey | null>(null);
  const [kept, setKept] = useState(false);
  const [pasted, setPasted] = useState("");
  const [keyProblem, setKeyProblem] = useState<string | null>(null);
  const [tileText, setTileText] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number>(30);
  const [slippageBps, setSlippageBps] = useState<number>(200);
  const [agreed, setAgreed] = useState("");
  const [token, setToken] = useState<TokenRow | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [priceFailed, setPriceFailed] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [tick, setTick] = useState(0);
  const [signing, setSigning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [order, setOrder] = useState<SignedOrder | null>(null);
  const result = useRef<HTMLHeadingElement>(null);
  const { coin } = chest;
  const tile = tileFromName(tileText);
  const limit = BigInt(chest.maxPerTile);
  const balance = BigInt(chest.balance);

  useEffect(() => {
    let gone = false;
    void keyCode().then(({ rememberedKey }) => {
      const found = rememberedKey(chest.keyHash);
      if (gone || !found) return;
      setKey(found);
      setKept(true);
    }).catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [chest.keyHash]);

  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (BURN_MAP_EXAMPLE || !coin.address || token) return;
    let gone = false;
    fetchTokenSnapshot("mainnet", coin.address)
      .then((found) => {
        if (gone) return;
        setToken(found.token);
        setTokenFailed(!found.token);
      })
      .catch(() => !gone && setTokenFailed(true));
    return () => {
      gone = true;
    };
  }, [coin.address, token, tick]);

  useEffect(() => {
    if (tile === null) return;
    if (BURN_MAP_EXAMPLE) return setLive({ tile, price: MIN_PRICE });
    let gone = false;
    readForOrder(BigInt(chest.id), tile)
      .then((now) => {
        if (gone) return;
        setLive({ tile, price: now.price });
        setPriceFailed(false);
      })
      .catch(() => !gone && setPriceFailed(true));
    return () => {
      gone = true;
    };
  }, [chest.id, tile, tick]);

  const price = live && live.tile === tile ? live.price : null;
  const read = typed === null ? null : readAmount(typed, "buy", 18, "OKB");
  const spend = read === null ? (price === null ? 0n : priceToPay(price)) : read.ok ? read.value : 0n;
  const quoteKey = `${spend}`;
  const agreeKey = `${tile}:${spend}`;

  useEffect(() => {
    if (spend <= 0n || (!token && !BURN_MAP_EXAMPLE)) return;
    let gone = false;
    const timer = setTimeout(() => {
      readQuote(token as TokenRow, spend)
        .then(({ out }) => !gone && setQuote({ key: quoteKey, out, error: out > 0n ? null : "That amount is too small to buy anything." }))
        .catch(() => !gone && setQuote((now) => (now?.key === quoteKey && now.out > 0n ? now : { key: quoteKey, out: 0n, error: "Couldn't get a price for this coin. Trying again." })));
    }, 250);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [quoteKey, token, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const out = quote?.key === quoteKey ? quote.out : 0n;
  const amountProblem =
    read && !read.ok && typed?.trim() ? read.message
      : spend > 0n && price !== null && spend < price ? `${tileText.toUpperCase()} costs ${floorUnits(priceToPay(price), 18)} OKB. Enter at least that.`
        : spend > limit ? `This war chest allows ${floorUnits(limit, 18)} OKB per order.`
          : spend > balance ? `This war chest holds ${floorUnits(balance, 18)} OKB.`
            : null;
  const mustAgree = price !== null && spend > 0n && !amountProblem && needsConfirm(spend, price);

  async function paste(text: string) {
    setPasted(text);
    setKeyProblem(null);
    setProblem(null);
    setKey(null);
    if (!text.trim()) return;
    try {
      const found = (await keyCode()).readKey(text);
      if (!found) return setKeyProblem("This is not a commander key. It starts with okpad-commander-.");
      if (found.keyHash !== chest.keyHash) return setKeyProblem(`This is key ${keyName(found.keyHash)}. This war chest listens to key ${keyName(chest.keyHash)}.`);
      setKey(found);
    } catch {
      setKeyProblem("The key couldn't be read. Reload the page and try again.");
    }
  }

  async function sign() {
    if (signing) return;
    setProblem(null);
    if (!key) return setProblem("Paste the commander key first.");
    if (tile === null) return setProblem("Enter a tile, for example E5.");
    if (amountProblem) return setProblem(amountProblem);
    if (price === null) return setProblem(priceFailed ? "The tile's price can't be read right now. Try again in a moment." : "Wait a moment for the tile's price.");
    if (mustAgree && agreed !== agreeKey) return setProblem("This spends much more than the tile costs. Tick the box if that is what you want.");
    if (out <= 0n) return setProblem(quote?.error ?? "Wait a moment for the coin's price.");
    if (BURN_MAP_EXAMPLE || !BURN_MAP_COMMAND_ADDRESS) return setProblem("This is example data, so no order can be signed here.");
    setSigning(true);
    try {
      const now = await readForOrder(BigInt(chest.id), tile);
      const { signOrder, verifyOrder } = await keyCode();
      const signed = signOrder(key.code, BURN_MAP_COMMAND_ADDRESS, {
        chest: BigInt(chest.id), tile, spend, minCoinsOut: computeMinAmountOut(out, slippageBps), nonce: now.chest.nonce, deadline: BigInt(now.seconds + minutes * 60),
      });
      const wrong = verifyOrder(signed) ? orderProblem(signed, { contract: BURN_MAP_COMMAND_ADDRESS, chest: now.chest, price: now.price, seconds: now.seconds }) : "The signature didn't pass its own check. Reload the page and try again.";
      if (wrong) return setProblem(wrong);
      setOrder(signed);
      requestAnimationFrame(() => result.current?.focus());
    } catch {
      setProblem("X Layer can't be read right now, so nothing was signed. Try again in a moment.");
    } finally {
      setSigning(false);
    }
  }

  if (order) {
    return (
      <div className="mt-4" data-testid="signed-order">
        <h3 ref={result} tabIndex={-1} className="text-[15px] font-semibold outline-none">
          <T>Your order is ready</T>
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-mute">
          <T>It takes {v(tileName(order.tile))} for {v(coin.symbol)} with {v(floorUnits(order.spend, 18))} OKB from the war chest, until {v(untilText(order.deadline))}. It has not been sent. Anyone you give it to can submit it, and they pay the network fee.</T>
        </p>
        <div className="mt-2 flex flex-wrap gap-x-5">
          <CopyButton text={() => orderLink(order)}><T>Copy link</T></CopyButton>
          <CopyButton text={() => orderToText(order)}><T>Copy order</T></CopyButton>
          <button type="button" className={textLink} onClick={() => saveFile(`okpad-order-chest-${chest.id}-${tileName(order.tile)}.txt`, orderToText(order))}>
            <T>Save as a file</T>
          </button>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-mute"><T>The link is long. If a chat app cuts it off, send the file. It does not contain your key.</T></p>
        <button type="button" className={mainButton} onClick={() => onSubmitNow(order)}>
          <T>Submit it myself</T>
        </button>
        <button type="button" className={`mt-1 ${textLink}`} onClick={() => setOrder(null)}>
          <T>Sign another order</T>
        </button>
        <p className="mt-1 text-[13px] leading-relaxed text-mute"><T>Orders run one after another. If you sign two now, only the one submitted first can run.</T></p>
      </div>
    );
  }

  return (
    <form
      noValidate
      data-testid="sign-order"
      onSubmit={(event) => {
        event.preventDefault();
        void sign();
      }}
    >
      {kept && key ? (
        <p className="mt-4 text-[13px] leading-relaxed text-mute">
          <T>Using key {v(keyName(key.keyHash))}, kept in this browser.</T>{" "}
          <button type="button" className="text-ink underline underline-offset-4" onClick={() => void keyCode().then(({ forgetKey }) => { forgetKey(key.keyHash); setKept(false); setKey(null); })}>
            <T>Remove it from this browser</T>
          </button>
        </p>
      ) : (
        <LongField id="sign-key" label={t("Commander key")} rows={3} value={pasted} onChange={(text) => void paste(text)} problem={keyProblem} placeholder="okpad-commander-…" />
      )}
      {kept ? null : <p className="mt-1.5 text-[13px] leading-relaxed text-mute"><T>The key stays in this browser. You need no wallet and no OKB to sign.</T></p>}

      <Field id="sign-tile" label={t("Tile")} placeholder="E5" value={tileText} onChange={(value) => { setTileText(value); setProblem(null); }} problem={tileText.trim() && tile === null ? t("Tiles go from A1 to J10.") : null} aside={tile === null ? null : price !== null ? t`Costs ${floorUnits(priceToPay(price), 18)} OKB` : priceFailed ? t("Price can't be read") : t("Checking…")} />
      <Field id="sign-spend" label={t("OKB to spend")} unit="OKB" value={typed ?? (spend > 0n ? floorUnits(spend, 18) : "")} onChange={(value) => { setTyped(value === "" ? null : value); setProblem(null); }} problem={amountProblem} aside={t`Up to ${floorUnits(limit < balance ? limit : balance, 18)} OKB`} />
      {mustAgree && price !== null ? (
        <Tick checked={agreed === agreeKey} onChange={(on) => setAgreed(on ? agreeKey : "")}>
          <T>Yes, spend {v(floorUnits(spend, 18))} OKB on a tile that costs {v(floorUnits(priceToPay(price), 18))}. All of it is spent.</T>
        </Tick>
      ) : null}
      <dl className="mt-3 grid gap-1.5 text-[13px]">
        <Row term={t`${coin.symbol} burned, about`} strong>{out > 0n ? formatTokens(out) : spend > 0n && !quote?.error && !tokenFailed ? t("Checking…") : "-"}</Row>
        <Row term={t("At least")}>{out > 0n ? formatTokens(computeMinAmountOut(out, slippageBps)) : "-"}</Row>
        <Choice term={t("Stop if it burns less by")} label={t("Allowed price move")} options={SLIPPAGE_CHOICES} value={slippageBps} text={(bps) => `${bps / 100}%`} onChange={setSlippageBps} />
        <Choice term={t("Valid for")} label={t("Time limit")} options={MINUTES} value={minutes} text={minutesText} onChange={setMinutes} />
      </dl>
      {tokenFailed || (quote?.key === quoteKey && quote.error) ? <p className="mt-2 text-[13px] text-sell">{quote?.error ?? t("This coin can't be read right now. Trying again.")}</p> : null}
      <button type="submit" disabled={signing} className={mainButton} data-testid="sign-submit">
        {signing ? t("Signing…") : t("Sign order")}
      </button>
      {problem ? (
        <p className="mt-3 text-sm leading-relaxed text-sell" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function Choice<T extends number>({ term, label, options, value, text, onChange }: { term: string; label: string; options: readonly T[]; value: number; text: (option: T) => string; onChange: (option: T) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-mute">{term}</dt>
      <dd className="flex gap-1" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={`tap px-2 text-[13px] sm:min-h-7 ${value === option ? "font-semibold text-ink underline underline-offset-4" : "text-mute hover:text-ink"}`}>
            {text(option)}
          </button>
        ))}
      </dd>
    </div>
  );
}
