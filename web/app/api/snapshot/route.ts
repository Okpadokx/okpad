import { NextRequest } from "next/server";
import { getLaunchSnapshot, SNAPSHOT_CACHE_CONTROL } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const snapshot = await getLaunchSnapshot(chain);
    return Response.json(snapshot, {
      headers: {
        "Cache-Control": SNAPSHOT_CACHE_CONTROL,
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json({ error: "Snapshot unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
