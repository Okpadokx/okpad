"use client";

import { useLocale } from "@/components/LocaleProvider";
import { useRef } from "react";
import { coinLabel, MapPicture } from "@/components/map/MapPicture";
import { MAP_COLUMNS, neighbours, RECENT_SECONDS, tileName, type MapCoin, type Tile } from "@/lib/burnMap";

/** The 100 tiles. One tab stop, arrow keys move between tiles, Enter opens one. */
export function Board({ tiles, coins, now, selected, onSelect }: { tiles: Tile[]; coins: MapCoin[]; now: number; selected: number; onSelect: (id: number) => void }) {
  const { tx } = useLocale();
  const grid = useRef<HTMLDivElement>(null);
  function onKeyDown(event: React.KeyboardEvent) {
    const side = ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].indexOf(event.key);
    const from = Number((event.target as HTMLElement).dataset.tile);
    if (side < 0 || Number.isNaN(from)) return;
    event.preventDefault();
    const next = neighbours(from)[side]!;
    if (next >= 0) grid.current?.querySelector<HTMLElement>(`[data-tile="${next}"]`)?.focus();
  }
  return (
    <div
      ref={grid}
      role="group"
      aria-label={tx("The map, 10 by 10 tiles. Arrow keys move between tiles.")}
      onKeyDown={onKeyDown}
      className="grid gap-1.5 sm:gap-2"
      style={{ gridTemplateColumns: `repeat(${MAP_COLUMNS}, minmax(0, 1fr))` }}
      data-testid="burn-map"
    >
      {tiles.map((tile, id) => {
        const coin = tile.coin >= 0 ? coins[tile.coin] : undefined;
        const [, right, down] = neighbours(id);
        const joins = (other: number) => tile.coin >= 0 && other >= 0 && tiles[other]!.coin === tile.coin;
        const recent = coin && now - tile.takenAt < RECENT_SECONDS;
        return (
          <button
            key={id}
            type="button"
            data-tile={id}
            tabIndex={id === Math.max(0, selected) ? 0 : -1}
            aria-pressed={selected === id}
            aria-label={`${tileName(id)}, ${coin ? coinLabel(coin) : tx("free")}`}
            onClick={() => onSelect(id)}
            className={`relative flex aspect-square items-center justify-center rounded-md border transition-colors sm:rounded-lg ${
              selected === id ? "border-ink" : recent ? "border-white/35 hover:border-white/60" : coin ? "border-white/[0.12] hover:border-white/40" : "border-white/[0.06] hover:border-white/30"
            }`}
          >
            {coin ? <MapPicture coin={coin} className="w-[58%]" /> : null}
            {joins(right) ? <span aria-hidden="true" className="absolute left-full top-1/2 -mt-px h-px w-1.5 bg-white/25 sm:w-2" /> : null}
            {joins(down) ? <span aria-hidden="true" className="absolute left-1/2 top-full -ml-px h-1.5 w-px bg-white/25 sm:h-2" /> : null}
          </button>
        );
      })}
    </div>
  );
}
