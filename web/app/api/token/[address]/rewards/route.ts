import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { readPaidToWallet } from "@/lib/metrics/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** What this coin has paid one wallet as a holder. `paid` is null when the payout history is not complete right now. */
export async function GET(request: NextRequest, context: { params: Promise<{ address: string }> }) {
  const { address } = await context.params;
  const wallet = request.nextUrl.searchParams.get("wallet") ?? "";
  const chain = request.nextUrl.searchParams.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") return Response.json({ error: "Unknown chain" }, { status: 400 });
  if (!isAddress(address) || !isAddress(wallet)) return Response.json({ error: "Invalid address" }, { status: 400 });
  try {
    const paid = await readPaidToWallet(chain, address, wallet);
    return Response.json({ paid: paid === null ? null : paid.toString() }, { headers: { "Cache-Control": paid === null ? "no-store" : "public, s-maxage=30, stale-while-revalidate=120" } });
  } catch {
    return Response.json({ error: "Payout history unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
