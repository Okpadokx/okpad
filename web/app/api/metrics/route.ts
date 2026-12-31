import { NextRequest } from "next/server";
import { makePublicReadLimiter, METRICS_READ_LIMIT, publicReadDenied } from "@/lib/publicReadLimit";
import { getMetrics, METRICS_CACHE_CONTROL } from "@/lib/metrics/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const limiter = makePublicReadLimiter(METRICS_READ_LIMIT);

export async function GET(request: NextRequest) {
  const denied = publicReadDenied(request, limiter);
  if (denied) return denied;
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const metrics = await getMetrics(chain);
    return Response.json(metrics, {
      headers: {
        "Cache-Control": METRICS_CACHE_CONTROL,
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json(
      { error: "Metrics unavailable" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
