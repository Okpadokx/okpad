"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { pageTitle } from "@/components/earn/styles";
import { MapPicture } from "@/components/map/MapPicture";
import { useChest, useChests } from "@/components/map/chests/useChests";
import { useWalletSession } from "@/components/WalletSession";
import { formatOkb } from "@/lib/format";
import { orderToText, type ChestInfo, type ChestList, type SignedOrder } from "@/lib/chestOrder";

// Wallet, price and key code loads once somebody opens a war chest, not with the page.
const loading = () => (
  <p className="text-sm text-mute" role="status">
    Loading…
  </p>
);
const ChestPanel = dynamic(() => import("@/components/map/chests/ChestPanel").then((m) => m.ChestPanel), { loading });
const OpenChest = dynamic(() => import("@/components/map/chests/OpenChest").then((m) => m.OpenChest), { loading });
const SubmitOrder = dynamic(() => import("@/components/map/chests/SubmitOrder").then((m) => m.SubmitOrder), { loading });
const ChestCoinFilter = dynamic(() => import("@/components/map/chests/ChestCoinFilter").then((m) => m.ChestCoinFilter), { loading });

type Side = { is: "none" } | { is: "chest"; id: number } | { is: "open" } | { is: "submit"; text: string };
type Coin = ChestInfo["coin"];
const link = "tap inline-flex items-center text-sm text-ink underline underline-offset-4 disabled:text-mute disabled:no-underline";

export function ChestsView({ initial, startChest }: { initial: ChestList | null; startChest: number | null }) {
  const { account } = useWalletSession();
  const [coin, setCoin] = useState<Coin | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [page, setPage] = useState(1);
  const [side, setSide] = useState<Side>(startChest ? { is: "chest", id: startChest } : { is: "none" });
  const panel = useRef<HTMLDivElement>(null);
  const { list, failed, old, refresh } = useChests({ coin: coin?.address, page }, initial);
  const mine = useChests(account ? { opener: account, page: 1 } : null);
  const opened = useChest(side.is === "chest" ? side.id : null);
  const picked = side.is === "chest" ? (opened.chest ?? [...(list?.chests ?? []), ...(mine.list?.chests ?? [])].find((c) => c.id === side.id) ?? null) : null;

  const show = useCallback((next: Side) => {
    setSide(next);
    window.history.replaceState(null, "", next.is === "chest" ? `/map/chests?chest=${next.id}` : "/map/chests");
    // On a phone it opens under the list.
    if (next.is !== "none" && window.innerWidth < 1024) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
  }, []);

  // An order link carries the order after the #, which browsers never send to a server.
  useEffect(() => {
    const read = () => {
      if (window.location.hash.startsWith("#order=")) setSide({ is: "submit", text: window.location.hash.slice(7) });
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const { refresh: refreshMine } = mine;
  const { refresh: refreshOpened } = opened;
  const changed = useCallback(() => {
    const all = () => {
      refresh();
      refreshMine();
      refreshOpened();
    };
    all();
    // The server keeps an answer for a few seconds.
    setTimeout(all, 9_000);
  }, [refresh, refreshMine, refreshOpened]);

  const close = () => show({ is: "none" });
  const pick = (id: number) => show({ is: "chest", id });
  // Only the example uses these: its coins are in no other list.
  const known = [...new Map((initial?.chests ?? []).map((c) => [c.coin.address, c.coin])).values()];
  const yours = mine.list?.chests ?? [];

  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-16 pt-5 sm:px-4 sm:pt-8">
      <h1 className={pageTitle}>War chests</h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute">A war chest holds OKB for one coin. Its commander signs orders that spend it on tiles of the Burn Map.</p>
      {list?.example ? (
        <p className="mt-1 text-[13px] text-mute" role="note" data-testid="example-note">
          Example data. These coins and war chests are invented.
        </p>
      ) : null}
      {old ? (
        <p className="mt-2 text-[13px] text-amber-300" role="status">
          X Layer isn&apos;t answering. These numbers may be old.
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-x-6">
        <button type="button" className={link} onClick={() => show({ is: "open" })}>
          Open a war chest
        </button>
        <button type="button" className={link} onClick={() => show({ is: "submit", text: "" })}>
          Submit an order
        </button>
        <a href="/map" className={link}>
          Back to the map
        </a>
      </div>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-20 gap-y-10 lg:grid-cols-[minmax(0,540px)_minmax(0,340px)] lg:justify-between">
        <div className="min-w-0">
          {yours.length > 0 ? (
            <section aria-labelledby="yours-heading" className="mb-9">
              <h2 id="yours-heading" className="font-display text-sm font-semibold text-ink">
                Opened by you
              </h2>
              <Rows chests={yours} picked={side.is === "chest" ? side.id : null} onPick={pick} />
            </section>
          ) : null}
          <section aria-labelledby="chests-heading">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="chests-heading" className="font-display min-w-0 truncate text-sm font-semibold text-ink">
                {coin ? `For ${coin.name}` : "Fullest war chests"}
              </h2>
              <button
                type="button"
                className="tap inline-flex shrink-0 items-center text-[13px] text-mute underline underline-offset-4 hover:text-ink"
                aria-expanded={coin ? undefined : filtering}
                onClick={() => {
                  setFiltering(!coin && !filtering);
                  setCoin(null);
                  setPage(1);
                }}
              >
                {coin ? "Show all coins" : filtering ? "Cancel" : "Choose a coin"}
              </button>
            </div>
            {filtering ? (
              <ChestCoinFilter
                coins={known}
                onPick={(next) => {
                  setCoin(next);
                  setFiltering(false);
                  setPage(1);
                }}
              />
            ) : null}
            {!list ? (
              <p className="mt-3 text-sm text-mute" role="status">
                {failed ? "War chests can't be loaded right now. This page keeps trying." : "Loading war chests…"}
              </p>
            ) : list.chests.length === 0 ? (
              <p className="mt-3 text-sm text-mute">{coin ? `Nobody has opened a war chest for ${coin.symbol} yet.` : "Nobody has opened a war chest yet."}</p>
            ) : (
              <Rows chests={list.chests} picked={side.is === "chest" ? side.id : null} onPick={pick} />
            )}
            {list && list.pages > 1 ? (
              <nav aria-label="Pages" className="mt-2 flex items-center gap-x-6 text-[13px] text-mute">
                <button type="button" className={link} disabled={list.page <= 1} onClick={() => setPage(list.page - 1)}>
                  Previous
                </button>
                <span className="tabular">
                  Page {list.page} of {list.pages}
                </span>
                <button type="button" className={link} disabled={list.page >= list.pages} onClick={() => setPage(list.page + 1)}>
                  Next
                </button>
              </nav>
            ) : null}
            {list?.partial ? <p className="mt-2 text-[13px] text-mute">There are too many war chests to list them all. Open any other one by its number.</p> : null}
          </section>
          <ByNumber onPick={pick} />
        </div>

        <div ref={panel} className="min-w-0 scroll-mt-28">
          {side.is === "chest" ? (
            picked ? (
              <ChestPanel key={picked.id} chest={picked} onClose={close} onChanged={changed} onSubmitOrder={(order: SignedOrder) => show({ is: "submit", text: orderToText(order) })} />
            ) : (
              <p className="text-sm text-mute" role="status">
                {opened.missing ? `There is no war chest ${side.id}.` : opened.failed ? "This war chest can't be loaded right now. This page keeps trying." : "Loading the war chest…"}
              </p>
            )
          ) : side.is === "open" ? (
            <OpenChest
              coins={known}
              startCoin={coin?.address ?? null}
              onClose={close}
              onOpened={changed}
              onShow={pick}
            />
          ) : side.is === "submit" ? (
            <SubmitOrder start={side.text} onClose={close} onDone={changed} />
          ) : (
            <div className="text-[15px] leading-relaxed text-mute">
              <p className="text-ink">Choose a war chest to see it.</p>
              <p className="mt-2">Its opener can withdraw everything, including OKB that others added. Only add to one if you trust them.</p>
            </div>
          )}
        </div>
      </div>

      <details className="mt-10 text-sm">
        <summary className="tap flex w-fit cursor-pointer list-none items-center text-ink underline underline-offset-4 [&::-webkit-details-marker]:hidden">How war chests work</summary>
        <div className="mt-1 max-w-[68ch] space-y-3 text-[15px] leading-relaxed text-mute">
          <p>Anyone can open a war chest for a coin and put OKB in it. The OKB can leave in two ways: into tiles for that coin, which buys and burns it, or back to the wallet that opened the war chest.</p>
          <p>The commander is whoever holds its commander key. They pick a tile and an amount and sign an order on their own device, without a wallet or OKB. Anyone can submit the signed order and pays the network fee. Each order runs once.</p>
          <p>The commander key uses ML-DSA-65, a type of signature designed to hold even against quantum computers, which may one day break the ones wallets use today. X Layer checks it before an order runs. Only orders are signed this way. Your wallet still signs the normal way when you open a war chest, add OKB, withdraw or submit an order.</p>
          <p>If a key is lost or stolen, withdraw or change the commander at once. Whoever has the key can spend the whole war chest on tiles, one order at a time up to its limit. They can&apos;t send the OKB to themselves, but if they hold the coin they can sell into those purchases and profit. Keep little OKB in a war chest.</p>
          <p>The opener can withdraw everything, including OKB that others added. A burn does not promise a higher price. The contracts have had no independent audit.</p>
        </div>
      </details>
    </main>
  );
}

function Rows({ chests, picked, onPick }: { chests: readonly ChestInfo[]; picked: number | null; onPick: (id: number) => void }) {
  return (
    <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm" data-testid="chest-rows">
      {chests.map((chest) => (
        <li key={chest.id}>
          <button type="button" aria-pressed={picked === chest.id} onClick={() => onPick(chest.id)} className="group flex min-h-12 w-full items-center gap-3 py-2 text-left">
            <MapPicture coin={chest.coin} className="w-6 shrink-0" />
            <span className={`min-w-0 flex-1 truncate text-ink underline-offset-4 group-hover:underline ${picked === chest.id ? "underline" : ""}`}>{chest.coin.address ? chest.coin.name : "Unlisted coin"}</span>
            <span className="tabular text-[13px] text-mute">No. {chest.id}</span>
            <span className="tabular w-24 text-right text-ink">{formatOkb(BigInt(chest.balance), 4)} OKB</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ByNumber({ onPick }: { onPick: (id: number) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="mt-5 flex items-center gap-3 text-[13px] text-mute"
      onSubmit={(event) => {
        event.preventDefault();
        if (/^[1-9]\d{0,8}$/.test(text.trim())) onPick(Number(text.trim()));
      }}
    >
      <label htmlFor="chest-number">Open by number</label>
      <input id="chest-number" inputMode="numeric" autoComplete="off" value={text} onChange={(event) => setText(event.target.value.replace(/\D/g, "").slice(0, 9))} className="tap tabular w-24 rounded-lg border border-white/15 bg-transparent px-3 text-sm text-ink" />
      <button type="submit" className={link}>
        Show
      </button>
    </form>
  );
}
