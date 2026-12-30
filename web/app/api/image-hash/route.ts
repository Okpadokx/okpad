import { NextRequest, NextResponse } from "next/server";
import { cachedImageContentHash, fetchImageContentHash } from "@/lib/imageHash";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const limiter = new SlidingWindowIpRateLimiter(30, 60_000, 2_000);
const everyone = new SlidingWindowIpRateLimiter(60, 60_000, 1);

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
  // Each new address is a download of up to 2 MB, so all visitors together have a limit too.
  if (cachedImageContentHash(url) === undefined && !everyone.allow("all").allowed) {
    return NextResponse.json({ error: "Image checks are busy" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "30" } });
  }
  const hash = await fetchImageContentHash(url);
  return NextResponse.json(
    { hash },
    { headers: { "Cache-Control": hash ? "public, max-age=300, s-maxage=3600" : "private, max-age=60", "X-Content-Type-Options": "nosniff" } },
  );
}
