import { NextRequest, NextResponse } from "next/server";
import { artworkUploadsEnabled, getArtworkStore, ID_PATTERN, isArtworkBlocked, loadArtwork } from "@/lib/artwork";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

// Known images come from the CDN, so only requests for new or made-up ids are counted here.
const limiter = new SlidingWindowIpRateLimiter(300, 60_000, 2_000);
const NOT_FOUND = { status: 404, headers: { "Cache-Control": "public, max-age=0, s-maxage=60" } };

/** Serves an uploaded token image from the artwork store. The URL is short so it fits on chain cheaply. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = artworkUploadsEnabled();
  if (!token || !ID_PATTERN.test(id)) return new NextResponse("Not found", NOT_FOUND);
  if (!limiter.allow(extractClientIp(request.headers)).allowed) {
    return new NextResponse("Too many requests", { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
  }
  try {
    const store = getArtworkStore()!;
    if (await isArtworkBlocked(store, id)) {
      return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const image = await loadArtwork(store, id);
    if (!image) return new NextResponse("Not found", NOT_FOUND);
    return new NextResponse(image.stream, {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return new NextResponse("Image unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
