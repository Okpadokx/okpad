import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, type Address } from "viem";
import { getCreatorHoldings } from "@/lib/creatorHoldings";
import { isHiddenExploreToken } from "@/lib/config";
import { getPublicClient } from "@/lib/rpc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  const { address } = await context.params;
  if (!isAddress(address) || isHiddenExploreToken(address)) {
    return NextResponse.json({ error: "Token not found" }, { status: 404 });
  }
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const holdings = await getCreatorHoldings(getPublicClient(chain), getAddress(address) as Address, chain);
    return NextResponse.json(holdings, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } });
  } catch {
    return NextResponse.json({ error: "Creator holdings unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
