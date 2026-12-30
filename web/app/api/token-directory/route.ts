import { after, NextRequest, NextResponse } from "next/server";
import { cachedImageContentHash } from "@/lib/imageHash";
import { sharedImageContentHash } from "@/lib/imageHashShared";
import { parseMetadata } from "@/lib/metadata";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const HASH_CONCURRENCY = 4;
const MAX_HASHES_PER_REQUEST = 12;

async function hashImages(images: string[]): Promise<void> {
  const queue = images.slice(0, MAX_HASHES_PER_REQUEST);
  await Promise.all(
    Array.from({ length: Math.min(HASH_CONCURRENCY, queue.length) }, async () => {
      for (let img = queue.shift(); img; img = queue.shift()) await sharedImageContentHash(img);
    }),
  );
}

/**
 * Names, tickers, artwork references and content hashes of every OKPad launch, including
 * hidden test tokens, used only to warn about copycat launches. Returns no market data.
 */
export async function GET(request: NextRequest) {
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const snapshot = await readCachedLaunchSnapshotFull(chain);
    const items = snapshot.tokens;
    // Names, tickers and image links go out at once. Artwork that has no hash yet is downloaded after the
    // response, so a slow image host can never hold up the copycat check.
    const images = items.map((t) => parseMetadata(t.metadataURI).image);
    const hashes = images.map((img) => cachedImageContentHash(img));
    const missing = [...new Set(images.filter((img, i) => img && hashes[i] === undefined))];
    if (missing.length > 0) after(() => hashImages(missing));
    return NextResponse.json(
      {
        tokens: items.map((t, i) => ({
          address: t.address,
          name: t.name,
          symbol: t.symbol,
          metadataURI: t.metadataURI,
          imageHash: hashes[i] ?? undefined,
          // Launch order, so only later copies are flagged. The position only breaks ties within one factory.
          launchIndex: i,
          createdAt: t.createdAt,
          factory: t.factory,
          brandWarning: t.brandWarning,
        })),
      },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
    );
  } catch {
    return NextResponse.json({ error: "Directory unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
