import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { compactRow, MAX_ROW_RESULTS, MIN_QUERY, searchText, searchTokenRows, searchTokens } from "@/lib/publicList";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import { getAllPublicTokens } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const limiter = new SlidingWindowIpRateLimiter(90, 60_000, 5_000);
const MAX_OWN_TOKENS = 200;
const HEADERS = { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=60", "X-Content-Type-Options": "nosniff" };

/**
 * Searches every public token, also those left out of /api/snapshot when there are too many to send.
 * ?q=name, ticker or address. With &rows=1 the answer holds whole rows and how many tokens match. ?wallet=0x... returns the tokens a wallet launched or earns fees from.
 */
export async function GET(request: NextRequest) {
  const wallet = request.nextUrl.searchParams.get("wallet");
  const q = request.nextUrl.searchParams.get("q") ?? "";
  if (wallet !== null && !isAddress(wallet, { strict: false })) return Response.json({ error: "Invalid wallet address" }, { status: 400, headers: HEADERS });
  if (wallet === null && searchText(q.slice(0, 64)).length < MIN_QUERY) return Response.json({ tokens: [] }, { headers: HEADERS });
  if (!limiter.allow(extractClientIp(request.headers)).allowed) {
    return Response.json({ error: "Too many searches. Wait a moment." }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "30" } });
  }
  try {
    const all = await getAllPublicTokens("mainnet");
    if (wallet !== null) {
      const who = wallet.toLowerCase();
      const own = all.filter((t) => t.creator.toLowerCase() === who || t.feeRecipient.toLowerCase() === who);
      return Response.json({ tokens: own.slice(-MAX_OWN_TOKENS).map(compactRow), total: own.length }, { headers: HEADERS });
    }
    if (request.nextUrl.searchParams.get("rows") === "1") {
      const { rows, total } = searchTokenRows(all, q, MAX_ROW_RESULTS);
      return Response.json({ tokens: rows, total }, { headers: HEADERS });
    }
    return Response.json({ tokens: searchTokens(all, q) }, { headers: HEADERS });
  } catch {
    return Response.json({ error: "Search is unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
