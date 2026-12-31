import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, type Address } from "viem";
import { readCoinFacts } from "@/lib/coinWarningReads";
import { buildCoinWarnings, okpadLaunchNote } from "@/lib/coinWarnings";
import { coinWarningsEnabled } from "@/lib/coinWarningsFlag";
import { CHAINS } from "@/lib/chains";
import { getPublicClient } from "@/lib/rpc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  if (!coinWarningsEnabled()) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const { address } = await context.params;
  if (!isAddress(address)) {
    return NextResponse.json({ error: "Token not found" }, { status: 404 });
  }
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  try {
    const token = getAddress(address) as Address;
    const facts = await readCoinFacts(getPublicClient(chain), token, {
      positionManager: CHAINS[chain].positionManager,
    });
    return NextResponse.json(
      {
        warnings: buildCoinWarnings(facts),
        okpadNote: okpadLaunchNote(token),
      },
      { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } },
    );
  } catch {
    return NextResponse.json({ error: "Warnings unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
