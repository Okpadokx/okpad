"use client";

import { useLocale } from "@/components/LocaleProvider";
import { T } from "@/components/T";
import { MapPicture } from "@/components/map/MapPicture";
import { agoText, tileName, type MapPayload } from "@/lib/burnMap";
import { formatOkb } from "@/lib/format";

export function CaptureFeed({ payload, now }: { payload: MapPayload; now: number }) {
  const { tx } = useLocale();
  const { coins, feed } = payload;
  return (
    <section aria-labelledby="feed-heading" className="min-w-0">
      <h2 id="feed-heading" className="font-display text-sm font-semibold text-ink">
        <T k="map.latest" />
      </h2>
      {feed.length === 0 ? <p className="mt-2 text-sm text-mute"><T k="map.nothing" /></p> : null}
      <ol className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm">
        {feed.slice(0, 5).map((c) => {
          const coin = coins[c.coin];
          return (
            <li key={c.id} className="flex min-h-12 items-center gap-3 py-2">
              {coin ? <MapPicture coin={coin} className="w-6 shrink-0" /> : null}
              <span className="min-w-0 flex-1 truncate text-mute">
                <T k="map.took" vars={{ coin: <span className="text-ink">{coin?.address ? coin.symbol : tx("Unlisted coin")}</span>, tile: <span className="tabular text-ink">{tileName(c.tile)}</span> }} />
              </span>
              <span className="tabular text-[13px] text-mute">{formatOkb(BigInt(c.okb), 3)} OKB</span>
              <span className="w-16 text-right text-[13px] text-mute">{tx(agoText(now - c.at))}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
