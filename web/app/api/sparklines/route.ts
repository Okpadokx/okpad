import { NextRequest } from "next/server";
import { makePublicReadLimiter, publicReadDenied, SPARKLINE_READ_LIMIT } from "@/lib/publicReadLimit";
import { readSparklines } from "@/lib/sparklineService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Real 24 hour price lines for the home page cards. */
const limiter = makePublicReadLimiter(SPARKLINE_READ_LIMIT);

export async function GET(request: NextRequest) {
  const denied = publicReadDenied(request, limiter);
  if (denied) return denied;
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    return Response.json(
      { series: await readSparklines(chain) },
      { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=600" } },
    );
  } catch {
    return Response.json({ error: "Price history unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
