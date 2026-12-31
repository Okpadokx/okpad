import { NextRequest } from "next/server";
import { makePublicReadLimiter, publicReadDenied, SNAPSHOT_READ_LIMIT } from "@/lib/publicReadLimit";
import { getLaunchSnapshotJson, SNAPSHOT_CACHE_CONTROL } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const limiter = makePublicReadLimiter(SNAPSHOT_READ_LIMIT);

export async function GET(request: NextRequest) {
  const denied = publicReadDenied(request, limiter);
  if (denied) return denied;
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    return new Response(await getLaunchSnapshotJson(chain), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": SNAPSHOT_CACHE_CONTROL,
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json({ error: "Snapshot unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
