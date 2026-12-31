import { MapPicture } from "@/components/map/MapPicture";
import { coinsText, standings, type MapCoin } from "@/lib/burnMap";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

export function Standings({ coins }: { coins: MapCoin[] }) {
  const { t } = useLocale();
  const order = standings(coins).filter((i) => coins[i]!.tiles > 0).slice(0, 5);
  return (
    <section aria-labelledby="standings-heading" className="min-w-0">
      <h2 id="standings-heading" className="font-display text-sm font-semibold text-ink">
        <T>Most tiles</T>
      </h2>
      {order.length === 0 ? <p className="mt-2 text-sm text-mute"><T>No coin holds a tile yet.</T></p> : null}
      <ol className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm">
        {order.map((i) => {
          const coin = coins[i]!;
          return (
            <li key={coin.address} className="flex min-h-12 items-center gap-3 py-2">
              <MapPicture coin={coin} className="w-6 shrink-0" />
              <a href={`/token/${coin.address}`} className="min-w-0 flex-1 truncate text-ink hover:underline hover:underline-offset-4">
                {coin.name}
              </a>
              <span className="tabular text-[13px] text-mute"><T>{v(coinsText(BigInt(coin.burned)))} burned</T></span>
              <span className="tabular w-14 text-right text-ink">{coin.tiles === 1 ? t("1 tile") : t`${coin.tiles} tiles`}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
