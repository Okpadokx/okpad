"use client";

import { useLocale } from "@/components/LocaleProvider";
import { T } from "@/components/T";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { pageTitle } from "@/components/earn/styles";
import { Board } from "@/components/map/Board";
import { CaptureFeed } from "@/components/map/CaptureFeed";
import { Standings } from "@/components/map/Standings";
import { useBurnMap } from "@/components/map/useBurnMap";
import { WAR_CHESTS_ENABLED } from "@/lib/burnMapConfig";
import { spanText, tileFromName, type MapPayload } from "@/lib/burnMap";

// Wallet and price code loads once somebody opens a tile, not with the page.
const TilePanel = dynamic(() => import("@/components/map/TilePanel").then((m) => m.TilePanel), {
  loading: () => (
    <p className="text-sm text-mute" role="status">
      <T k="map.loadingTile" />
    </p>
  ),
});

export function BurnMapView({ initial, startTile }: { initial: MapPayload | null; startTile: string | null }) {
  const { tx, href } = useLocale();
  const { payload, tiles, clock, stale, failed, refresh } = useBurnMap(initial);
  const [selected, setSelected] = useState(() => tileFromName(startTile) ?? -1);
  const [, setBeat] = useState(0);
  const side = useRef<HTMLDivElement>(null);
  const now = clock();

  useEffect(() => {
    const timer = setInterval(() => setBeat((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const open = useCallback((id: number) => {
    setSelected(id);
    // On a phone the tile opens under the board.
    if (window.innerWidth < 1024) requestAnimationFrame(() => side.current?.scrollIntoView({ block: "nearest" }));
  }, []);
  const afterTake = useCallback(() => {
    void refresh();
    setTimeout(() => void refresh(), 6_000);
  }, [refresh]);

  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-16 pt-5 sm:px-4 sm:pt-8">
      <h1 className={pageTitle}><T k="map.title" /></h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute"><T k="map.intro" /></p>
      {payload?.example ? (
        <p className="mt-1 text-[13px] text-mute" role="note" data-testid="example-note">
          <T k="map.example" />
        </p>
      ) : null}
      {stale > 0 ? (
        <p className="mt-2 text-[13px] text-amber-300" role="status">
          <T k="map.stale" vars={{ time: tx(spanText(stale)) }} />
        </p>
      ) : null}

      <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-x-20 gap-y-8 lg:mt-9 lg:grid-cols-[minmax(0,540px)_minmax(0,340px)] lg:justify-between">
        <div className="w-full max-w-[540px]">
          <Board tiles={tiles} coins={payload?.coins ?? []} now={now} selected={selected} onSelect={open} />
          {!payload ? (
            <p className="mt-4 text-sm text-mute" role="status">
              {tx(failed ? "The map can't be loaded right now. This page keeps trying." : "Loading the map…")}
            </p>
          ) : null}
        </div>
        <div ref={side} className="min-w-0 scroll-mt-28">
          {selected >= 0 && payload ? (
            <TilePanel tile={selected} tiles={tiles} coins={payload.coins} clock={clock} onClose={() => setSelected(-1)} onTaken={afterTake} />
          ) : (
            <div className="text-[15px] leading-relaxed text-mute">
              <p className="text-ink"><T k="map.choose" /></p>
              <p className="mt-2"><T k="map.free" /></p>
            </div>
          )}
        </div>
      </div>

      {payload ? (
        <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-x-20 gap-y-9 md:grid-cols-2 sm:mt-16">
          <Standings coins={payload.coins} />
          <CaptureFeed payload={payload} now={now} />
        </div>
      ) : null}
      <details className="mt-10 text-sm">
        <summary className="tap flex w-fit cursor-pointer list-none items-center text-ink underline underline-offset-4 [&::-webkit-details-marker]:hidden"><T k="map.how" /></summary>
        <div className="mt-1 max-w-[68ch] space-y-3 text-[15px] leading-relaxed text-mute">
          <p><T k="map.how1" /></p>
          <p><T k="map.how2" /></p>
          <p><T k="map.how3" /></p>
        </div>
      </details>
      {WAR_CHESTS_ENABLED ? (
        <a href={href("/map/chests")} className="tap mt-1 flex w-fit items-center text-sm text-ink underline underline-offset-4">
          <T k="map.chests" />
        </a>
      ) : null}
    </main>
  );
}
