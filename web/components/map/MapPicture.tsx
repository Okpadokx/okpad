import { TokenArtwork } from "@/components/TokenArtwork";
import type { MapCoin } from "@/lib/burnMap";

/** A coin's round logo. An unlisted coin gets a plain plate. Example pictures are data links. */
export function MapPicture({ coin, className = "" }: { coin: { address: string | null; image: string }; className?: string }) {
  const shape = `rounded-full ${className}`;
  if (!coin.address) return <span aria-hidden="true" className={`block aspect-square bg-white/10 ${shape}`} />;
  if (coin.image.startsWith("data:")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={coin.image} alt="" className={`block aspect-square object-cover ${shape}`} />;
  }
  return <TokenArtwork address={coin.address} image={coin.image.startsWith("/i/") ? "https://okpad.family" + coin.image : coin.image} className={shape} />;
}

export function coinLabel(coin: MapCoin | undefined): string {
  return coin?.address ? coin.name || coin.symbol : "an unlisted coin";
}
