import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, type Address } from "viem";
import { getCreatorHoldings } from "@/lib/creatorHoldings";
import { isHiddenExploreToken } from "@/lib/config";
import { getPublicClient } from "@/lib/rpc";
import { findToken } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  const { address } = await context.params;
  if (!isAddress(address) || isHiddenExploreToken(address)) {
    return NextResponse.json({ error: "Token not found" }, { status: 404 });
  }
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  // Finding a launch takes up to 30 block reads, so addresses OKPad never launched stop here.
  const found = await findToken(chain, address).catch(() => null);
  if (found && !found.snapshot.token && (found.check === "unknown" || found.snapshot.impersonation)) {
    return NextResponse.json({ error: "Token not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (!found?.snapshot.token || found.check !== "launched") {
    return NextResponse.json({ error: "Token lookup unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const holdings = await getCreatorHoldings(getPublicClient(chain), getAddress(address) as Address, chain);
    return NextResponse.json(holdings, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } });
  } catch {
    return NextResponse.json({ error: "Creator holdings unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
