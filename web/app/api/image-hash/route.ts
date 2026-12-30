import { NextRequest, NextResponse } from "next/server";
import { fetchImageContentHash } from "@/lib/imageHash";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const limiter = new SlidingWindowIpRateLimiter(30, 60_000, 2_000);

/** Returns a SHA-256 content hash for a public HTTPS/IPFS/Arweave image URL (SSRF-guarded). */
export async function GET(request: NextRequest) {
  const ip = extractClientIp(request.headers);
  if (!limiter.allow(ip).allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }
  const url = request.nextUrl.searchParams.get("url");
  if (!url) {
    return NextResponse.json({ hash: null }, { headers: { "Cache-Control": "no-store" } });
  }
  const hash = await fetchImageContentHash(url);
  return NextResponse.json(
    { hash },
    { headers: { "Cache-Control": hash ? "public, max-age=300, s-maxage=3600" : "private, max-age=60", "X-Content-Type-Options": "nosniff" } },
  );
}
