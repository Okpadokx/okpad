import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { makePublicReadLimiter, MARKET_READ_LIMIT, publicReadDenied } from "@/lib/publicReadLimit";
import { getTokenMarketData, parseTimeframe } from "@/lib/marketData";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MARKET_CACHE_CONTROL = "public, s-maxage=15, stale-while-revalidate=60";

const limiter = makePublicReadLimiter(MARKET_READ_LIMIT);

export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  const denied = publicReadDenied(request, limiter);
  if (denied) return denied;
  const { address } = await context.params;
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  const timeframe = parseTimeframe(request.nextUrl.searchParams.get("timeframe"));
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  if (!isAddress(address)) {
    return Response.json({ error: "Invalid address" }, { status: 400 });
  }
  try {
    const snapshot = await getTokenSnapshot(chain, address);
    if (!snapshot.token) {
      return Response.json({ error: "Token not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const token = tokenFromJson(snapshot.token);
    const payload = await getTokenMarketData(chain, token, timeframe);
    return Response.json(payload, {
      headers: {
        "Cache-Control": MARKET_CACHE_CONTROL,
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json({ error: "Market data unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
