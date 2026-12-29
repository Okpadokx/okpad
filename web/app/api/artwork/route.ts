import { NextRequest, NextResponse } from "next/server";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import {
  ArtworkError,
  artworkPublicUrl,
  artworkUploadsEnabled,
  getArtworkStore,
  MAX_UPLOAD_BYTES,
  processArtwork,
  sharedUploadLimitAllows,
  storeArtwork,
} from "@/lib/artwork";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uploadLimiter = new SlidingWindowIpRateLimiter(10, 10 * 60_000, 2_000);
const dailyLimiter = new SlidingWindowIpRateLimiter(40, 24 * 60 * 60_000, 5_000);
const globalLimiter = new SlidingWindowIpRateLimiter(300, 60 * 60_000, 10);

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...HEADERS, ...extra } });
}

/** Tells the launch form whether image uploads are available. */
export async function GET() {
  return json({ enabled: artworkUploadsEnabled() });
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  const token = artworkUploadsEnabled();
  if (!token) return json({ error: "Image uploads aren't available. Paste an image link instead." }, 503);
  if (!sameOrigin(request)) return json({ error: "Uploads must come from this site." }, 403);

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

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    return json({ error: "That image is too large. Use an image under 1 MB." }, 413);
  }

  let bytes: Uint8Array;
  try {
    const buffer = await request.arrayBuffer();
    bytes = new Uint8Array(buffer);
  } catch {
    return json({ error: "The upload couldn't be read. Try again." }, 400);
  }

  try {
    const art = await processArtwork(bytes);
    await storeArtwork(getArtworkStore()!, art);
    return json({ url: artworkPublicUrl(art.id), id: art.id });
  } catch (err) {
    if (err instanceof ArtworkError) return json({ error: err.message }, err.status);
    return json({ error: "The image couldn't be saved. Try again, or paste an image link." }, 502);
  }
}
