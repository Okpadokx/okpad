import { NextRequest, NextResponse } from "next/server";
import { fetchImageContentHash } from "@/lib/imageHash";
import { parseMetadata } from "@/lib/metadata";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const hashes = new Array<string | null>(items.length).fill(null);
    const concurrency = 4;
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (cursor < items.length) {
          const i = cursor++;
          const img = parseMetadata(items[i]!.metadataURI).image;
          if (img) hashes[i] = await fetchImageContentHash(img).catch(() => null);
        }
      }),
    );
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
        })),
      },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" } },
    );
  } catch {
    return NextResponse.json({ error: "Directory unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
