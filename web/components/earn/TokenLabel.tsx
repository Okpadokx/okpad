import Link from "@/components/LocaleLink";
import { TokenArtwork } from "@/components/TokenArtwork";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";

/** Artwork, name and one quiet line, linked to the token page. */
export function TokenLabel({ token, children }: { token: TokenRow; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TokenArtwork address={token.address} image={parseMetadata(token.metadataURI).image} className="w-11 shrink-0 rounded-lg" />
      <div className="min-w-0">
        <Link
          href={`/token/${token.address}`}
          className="block truncate rounded text-sm font-medium text-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald"
        >
          {token.name} <span className="font-normal text-mute">{token.symbol}</span>
        </Link>
        <div className="mt-0.5 text-xs text-mute">{children}</div>
      </div>
    </div>
  );
}
