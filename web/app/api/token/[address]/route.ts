import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { getTokenSnapshot, SNAPSHOT_CACHE_CONTROL } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  const { address } = await context.params;
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  if (!isAddress(address)) {
    return Response.json({ error: "Invalid address" }, { status: 400 });
  }
  try {
    const snapshot = await getTokenSnapshot(chain, address);
    return Response.json(snapshot, {
      headers: {
        // "Not found" must not be cached: the token may have launched a second ago.
        "Cache-Control": snapshot.token ? SNAPSHOT_CACHE_CONTROL : "no-store",
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json({ error: "Token snapshot unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
