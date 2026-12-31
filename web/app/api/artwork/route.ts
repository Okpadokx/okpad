import { NextRequest, NextResponse } from "next/server";
import { isSameSiteRequest, readLimitedBody } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import {
  ArtworkError,
  artworkPublicUrl,
  artworkUploadsEnabled,
  getArtworkStore,
  MAX_UPLOAD_BYTES,
  processArtwork,
  SHARED_GLOBAL_HOURLY_LIMIT,
  SHARED_IP_DAILY_LIMIT,
  sharedUploadLimitAllows,
  storeArtwork,
} from "@/lib/artwork";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const uploadLimiter = new SlidingWindowIpRateLimiter(10, 10 * 60_000, 2_000);
const dailyLimiter = new SlidingWindowIpRateLimiter(SHARED_IP_DAILY_LIMIT, 24 * 60 * 60_000, 5_000);
const globalLimiter = new SlidingWindowIpRateLimiter(SHARED_GLOBAL_HOURLY_LIMIT, 60 * 60_000, 10);

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...HEADERS, ...extra } });
}

/** Tells the launch form whether image uploads are available. */
export async function GET() {
  return json({ enabled: artworkUploadsEnabled() });
}

export async function POST(request: NextRequest) {
  const token = artworkUploadsEnabled();
  if (!token) return json({ error: "Image uploads aren't available. Paste an image link instead." }, 503);
  if (!isSameSiteRequest(request.headers)) return json({ error: "Uploads must come from this site." }, 403);

  const ip = extractClientIp(request.headers);
  for (const limiter of [uploadLimiter, dailyLimiter]) {
    const limit = limiter.allow(ip);
    if (!limit.allowed) {
      return json({ error: "Too many image uploads. Wait a bit and try again, or paste an image link." }, 429, {
        "Retry-After": String(limit.retryAfterSec ?? 600),
      });
    }
  }
  const global = globalLimiter.allow("all");
  if (!global.allowed) {
    return json({ error: "Image uploads are busy right now. Try again later, or paste an image link." }, 429, {
      "Retry-After": String(global.retryAfterSec ?? 600),
    });
  }

  if (!(await sharedUploadLimitAllows(ip))) {
    return json({ error: "Too many image uploads. Wait a bit and try again, or paste an image link." }, 429, { "Retry-After": "3600" });
  }

  const read = await readLimitedBody(request, MAX_UPLOAD_BYTES);
  if (!read.ok) {
    return read.status === 413
      ? json({ error: "That image is too large. Use an image under 1 MB." }, 413)
      : json({ error: "The upload couldn't be read. Try again." }, 400);
  }

  try {
    const art = await processArtwork(read.bytes);
    await storeArtwork(getArtworkStore()!, art);
    return json({ url: artworkPublicUrl(art.id), id: art.id });
  } catch (err) {
    if (err instanceof ArtworkError) return json({ error: err.message }, err.status);
    return json({ error: "The image couldn't be saved. Try again, or paste an image link." }, 502);
  }
}
