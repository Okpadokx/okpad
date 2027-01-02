"use client";

import { useLocale } from "@/components/LocaleProvider";
import { T } from "@/components/T";
import { MapPicture } from "@/components/map/MapPicture";
import { coinsText, standings, type MapCoin } from "@/lib/burnMap";

export function Standings({ coins }: { coins: MapCoin[] }) {
  const { href } = useLocale();
  const order = standings(coins).filter((i) => coins[i]!.tiles > 0).slice(0, 5);
  return (
    <section aria-labelledby="standings-heading" className="min-w-0">
      <h2 id="standings-heading" className="font-display text-sm font-semibold text-ink">
        <T k="map.most" />
      </h2>
      {order.length === 0 ? <p className="mt-2 text-sm text-mute"><T k="map.none" /></p> : null}
      <ol className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm">
        {order.map((i) => {
          const coin = coins[i]!;
          return (
            <li key={coin.address} className="flex min-h-12 items-center gap-3 py-2">
              <MapPicture coin={coin} className="w-6 shrink-0" />
              <a href={href(`/token/${coin.address}`)} className="min-w-0 flex-1 truncate text-ink hover:underline hover:underline-offset-4">
                {coin.name}
              </a>
              <span className="tabular text-[13px] text-mute"><T k="map.burned" vars={{ amount: coinsText(BigInt(coin.burned)) }} /></span>
              <span className="tabular w-14 text-right text-ink">{coin.tiles === 1 ? <T k="map.tile1" /> : <T k="map.tileN" vars={{ n: coin.tiles }} />}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
