import { MapPicture } from "@/components/map/MapPicture";
import { agoText, tileName, type MapPayload } from "@/lib/burnMap";
import { formatOkb } from "@/lib/format";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

export function CaptureFeed({ payload, now }: { payload: MapPayload; now: number }) {
  const { t } = useLocale();
  const { coins, feed } = payload;
  return (
    <section aria-labelledby="feed-heading" className="min-w-0">
      <h2 id="feed-heading" className="font-display text-sm font-semibold text-ink">
        <T>Latest captures</T>
      </h2>
      {feed.length === 0 ? <p className="mt-2 text-sm text-mute"><T>Nothing yet. The next tile taken shows up here.</T></p> : null}
      <ol className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm">
        {feed.slice(0, 5).map((c) => {
          const coin = coins[c.coin];
          return (
            <li key={c.id} className="flex min-h-12 items-center gap-3 py-2">
              {coin ? <MapPicture coin={coin} className="w-6 shrink-0" /> : null}
              <span className="min-w-0 flex-1 truncate text-mute">
                <T><span className="text-ink">{v(coin?.address ? coin.symbol : t("Unlisted coin"))}</span> took <span className="tabular text-ink">{v(tileName(c.tile))}</span></T>
              </span>
              <span className="tabular text-[13px] text-mute">{formatOkb(BigInt(c.okb), 3)} OKB</span>
              <span className="w-16 text-right text-[13px] text-mute">{agoText(now - c.at)}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
