"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AddressLink } from "@/components/AddressLink";
import { CoinPicker } from "@/components/map/CoinPicker";
import { usePicks } from "@/components/map/usePicks";
import { MapPicture } from "@/components/map/MapPicture";
import { SLIPPAGE_CHOICES, useTakeTile } from "@/components/map/useTakeTile";
import { useWalletSession } from "@/components/WalletSession";
import { TradeFeedbackBanner } from "@/components/TradeFeedbackBanner";
import { agoText, MIN_PRICE, okbFixed, priceAt, priceToPay, secondsToFloor, spanText, startPrice, tileName, type MapCoin, type Tile } from "@/lib/burnMap";
import { CHAINS } from "@/lib/chains";
import { formatOkb, formatTokens } from "@/lib/format";
import { HIGH_PRICE_IMPACT_BPS } from "@/lib/trade";
import { floorUnits } from "@/lib/tradeChecks";

const PICK_KEY = "okpad.map.coin.v1";

function remembered(): string | null {
  try {
    return window.localStorage.getItem(PICK_KEY);
  } catch {
    return null;
  }
}
function remember(address: string) {
  try {
    window.localStorage.setItem(PICK_KEY, address);
  } catch {
    /* It is asked again next time. */
  }
}

/** Everything about one tile: who holds it, what it costs this second, and taking it. */
export function TilePanel({
  tile,
  tiles,
  coins,
  clock,
  onClose,
  onTaken,
}: {
  tile: number;
  tiles: Tile[];
  coins: MapCoin[];
  clock: () => number;
  onClose: () => void;
  onTaken: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(remembered);
  const row = tiles[tile]!;
  const holder = row.coin >= 0 ? coins[row.coin] : undefined;
  const session = useWalletSession();
  const picks = usePicks(true, session.account, coins);
  const coin = useMemo(() => picks.rows.find((r) => r.address.toLowerCase() === picked) ?? null, [picks.rows, picked]);
  const [, setBeat] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const price = () => priceAt(row, clock());
  const take = useTakeTile({ tile, price, coin, onTaken });
  const name = tileName(tile);
  const now = clock();
  const live = price();
  const falling = secondsToFloor(row, now);

  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setInterval(() => setBeat((n) => n + 1), falling === 0 ? 5_000 : calm ? 5_000 : 1_000);
    return () => clearInterval(timer);
  }, [falling === 0, tile]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => heading.current?.focus({ preventScroll: true }), [tile]);

  const connected = Boolean(take.session.account);
  const wrongNetwork = connected && take.session.walletChainId !== null && take.session.walletChainId !== 196;
  const spend = floorUnits(take.amount, 18, 6);
  const label = take.stage
    ? take.stage === "check"
      ? "Checking the tile…"
      : take.stage === "sent"
        ? "Waiting for X Layer…"
        : "Open your wallet to continue…"
    : take.session.loginPending
      ? "Opening sign-in…"
      : !coin
        ? "Choose a coin"
        : !connected
          ? `Connect wallet to take ${name}`
          : wrongNetwork
            ? `Switch network and take ${name}`
            : `Take ${name} for ${spend} OKB`;

  return (
    <section
      role="dialog"
      aria-label={`Tile ${name}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      data-testid="tile-panel"
      className="text-ink"
    >
      <div className="flex items-start gap-3">
        {holder ? <MapPicture coin={holder} className="mt-0.5 w-9 shrink-0" /> : null}
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold leading-tight outline-none">
            Tile {name}
          </h2>
          <p className="mt-0.5 text-[13px] leading-snug text-mute">
            {!holder ? (
              "Nobody holds this tile."
            ) : (
              <>
                Held by{" "}
                {holder.address ? (
                  <Link href={`/token/${holder.address}`} className="font-medium text-ink underline underline-offset-4">
                    {holder.name}
                  </Link>
                ) : (
                  "an unlisted coin"
                )}
                . Taken {agoText(now - row.takenAt)} by <AddressLink address={row.by} className="tabular text-ink hover:underline" /> for{" "}
                <span className="tabular text-ink">{formatOkb(row.paid)} OKB</span>.
              </>
            )}
          </p>
          {holder?.warning ? <p className="mt-1 text-[13px] text-sell">{holder.warning}</p> : null}
        </div>
        <button type="button" onClick={onClose} aria-label="Close tile" className="-mr-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded text-xl text-mute hover:text-ink">
          ×
        </button>
      </div>

      <div className="mt-4 border-t border-line pt-3">
        <p className="text-[13px] text-mute">{falling > 0 ? "Price right now" : "Price"}</p>
        <p className="tabular mt-0.5 text-[28px] font-semibold leading-none tracking-tight" aria-hidden="true" data-testid="tile-price">
          {okbFixed(live, falling > 0 ? 5 : 3)} <span className="text-base font-medium text-mute">OKB</span>
        </p>
        <p className="sr-only">{okbFixed(live, 5)} OKB</p>
        <p className="mt-1.5 text-[13px] text-mute">
          {falling > 0 ? `Falls to ${okbFixed(MIN_PRICE, 3)} OKB in ${spanText(falling)}, unless someone takes it first.` : "The lowest a tile can cost."}
        </p>
      </div>

      <form
        noValidate
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!coin) setChoosing(true);
          else void take.submit();
        }}
      >
        <p className="text-[13px] text-mute">Your coin</p>
        {coin && !choosing ? (
          <div className="mt-1 flex items-center gap-3">
            <MapPicture coin={coin} className="w-7 shrink-0" />
            <p className="min-w-0 flex-1 truncate text-sm font-medium">
              {coin.name} <span className="text-mute">{coin.symbol}</span>
            </p>
            <button type="button" disabled={Boolean(take.stage)} className="tap px-2 text-[13px] text-mute underline underline-offset-4 hover:text-ink" onClick={() => setChoosing(true)}>
              Change
            </button>
          </div>
        ) : (
          <CoinPicker
            list={picks}
            account={take.session.account}
            onPick={(address) => {
              setPicked(address);
              remember(address);
              setChoosing(false);
            }}
          />
        )}

        <div className="mt-4 flex items-baseline justify-between gap-3 text-[13px] text-mute">
          <label htmlFor="tile-amount">You spend</label>
          {take.okb !== null ? <span className="tabular">You have {floorUnits(take.okb, 18, 4)} OKB</span> : null}
        </div>
        <div className={`mt-1 flex items-center rounded-lg border bg-card focus-within:border-white/50 ${take.tooLow || take.problem ? "border-sell" : "border-white/15"}`}>
          <input
            id="tile-amount"
            inputMode="decimal"
            autoComplete="off"
            aria-describedby="tile-amount-note"
            aria-invalid={take.tooLow || Boolean(take.problem) || undefined}
            readOnly={Boolean(take.stage)}
            className="tabular h-11 min-w-0 flex-1 rounded-lg border-0 bg-transparent px-3 text-base"
            value={take.typed ?? spend}
            onChange={(event) => take.setAmount(event.target.value)}
            onBlur={() => take.typed?.trim() === "" && take.setAmount(null)}
          />
          <span className="pr-3 text-sm text-mute">OKB</span>
        </div>
        <div id="tile-amount-note" className="mt-2 text-[13px] leading-relaxed" aria-live="polite">
          {take.problem ? (
            <p className="text-sell">{take.problem}</p>
          ) : take.tooLow ? (
            <p className="text-sell">
              {name} costs {floorUnits(priceToPay(live), 18, 6)} OKB. Enter at least that.
            </p>
          ) : take.extra > 0n ? (
            <p className="text-amber-300" data-testid="overpay-note">
              This is {formatOkb(take.extra)} OKB more than the tile costs. All of it buys and burns {coin?.symbol ?? "your coin"}. Nothing comes back.
            </p>
          ) : null}
          {take.mustAgree && !take.tooLow ? (
            <label className="mt-2 flex items-start gap-2.5 text-ink">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={take.agreed} onChange={(event) => take.setAgreed(event.target.checked)} />
              <span>
                Yes, spend {spend} OKB on a tile that costs {formatOkb(live)}.
              </span>
            </label>
          ) : null}
        </div>

        {coin ? (
          <dl className="mt-3 grid gap-1.5 text-[13px]">
            <Row term={`${coin.symbol} burned, about`} strong>
              {take.quoteLoading ? "Checking…" : take.out > 0n ? formatTokens(take.out) : "-"}
            </Row>
            <Row term="At least">{take.minOut > 0n ? formatTokens(take.minOut) : "-"}</Row>
          </dl>
        ) : null}
        {coin ? (
          <details className="mt-1 text-[13px]">
            <summary className="tap flex w-fit cursor-pointer list-none items-center text-mute underline underline-offset-4 hover:text-ink sm:min-h-8 [&::-webkit-details-marker]:hidden">Details</summary>
            <dl className="mt-1 grid gap-1.5">
            <Row term="Price impact">{take.impactBps !== null ? (take.impactBps / 100).toFixed(2) + "%" : "-"}</Row>
            <Row term="Next person pays">{formatOkb(startPrice(take.amount))} OKB, falling</Row>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-mute">Stop if you get less by</dt>
              <dd className="flex gap-1" role="group" aria-label="Allowed price move">
                {SLIPPAGE_CHOICES.map((bps) => (
                  <button
                    key={bps}
                    type="button"
                    aria-pressed={take.slippageBps === bps}
                    onClick={() => take.setSlippageBps(bps)}
                    className={`tap px-2 text-[13px] sm:min-h-7 ${take.slippageBps === bps ? "font-semibold text-ink underline underline-offset-4" : "text-mute hover:text-ink"}`}
                  >
                    {bps / 100}%
                  </button>
                ))}
              </dd>
            </div>
            </dl>
          </details>
        ) : null}
        {take.quoteError ? <p className="mt-2 text-[13px] text-sell">{take.quoteError}</p> : null}
        {take.impactBps !== null && take.impactBps > HIGH_PRICE_IMPACT_BPS ? (
          <p className="mt-2 text-[13px] leading-relaxed text-sell" role="alert">
            This is a large buy for this pool. About {(take.impactBps / 100).toFixed(1)}% is lost to the price moving. A smaller amount burns more per OKB.
          </p>
        ) : null}

        <button
          type="submit"
          data-testid="take-submit"
          disabled={Boolean(take.stage) || take.session.loginPending}
          onPointerEnter={connected ? undefined : take.session.warmUp}
          onFocus={connected ? undefined : take.session.warmUp}
          className="mt-4 min-h-12 w-full rounded-lg bg-cta px-3 py-2 text-[15px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-default disabled:opacity-70"
        >
          {label}
        </button>
        <p className="mt-2 text-xs leading-relaxed text-mute">You receive no coins. They are bought and burned in one transaction, and someone can take the tile from you at any time.</p>
        <TradeFeedbackBanner feedback={take.feedback} explorer={CHAINS.mainnet.explorer} />
        {!take.feedback && !connected && take.session.connectError ? (
          <p className="mt-2.5 text-[13px] text-sell" role="alert">
            {take.session.connectError}
          </p>
        ) : null}
        {take.stage && take.slow ? (
          <p className="mt-2 text-[13px] leading-relaxed text-mute">
            {take.stage === "sent" ? "This is taking longer than usual." : "Nothing happens until you answer in your wallet. Can't see the request? Open the wallet app or extension."}{" "}
            <button type="button" className="text-ink underline underline-offset-4" onClick={take.stopWaiting}>
              Stop waiting
            </button>
          </p>
        ) : null}
      </form>
    </section>
  );
}

function Row({ term, strong = false, children }: { term: string; strong?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 truncate text-mute">{term}</dt>
      <dd className={`tabular shrink-0 text-right text-ink ${strong ? "text-[15px] font-semibold" : ""}`}>{children}</dd>
    </div>
  );
}
