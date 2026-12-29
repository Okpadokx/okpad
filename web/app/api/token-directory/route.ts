import { NextRequest, NextResponse } from "next/server";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Names, tickers and artwork of every OKPad launch, including hidden test tokens, used only
 * to warn about copycat launches. Returns no market data.
 */
export async function GET(request: NextRequest) {
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const snapshot = await readCachedLaunchSnapshotFull(chain);
    return NextResponse.json(
      {
        tokens: snapshot.tokens.map((t) => ({
          address: t.address,
          name: t.name,
          symbol: t.symbol,
          metadataURI: t.metadataURI,
        })),
      },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" } },
    );
  } catch {
    return NextResponse.json({ error: "Directory unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
