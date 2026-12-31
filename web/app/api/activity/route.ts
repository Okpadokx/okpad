import { NextRequest } from "next/server";
import { getPublicActivity } from "@/lib/activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return Response.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const activity = await getPublicActivity(chain);
    return Response.json(activity, {
      headers: {
        "Cache-Control": "public, s-maxage=10, stale-while-revalidate=60",
        Vary: "Accept-Encoding",
      },
    });
  } catch {
    return Response.json({ error: "Activity unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
