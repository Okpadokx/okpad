import { NextRequest, NextResponse } from "next/server";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import {
  TokenImageError,
  getTokenImageStore,
  tokenImageConfigError,
  tokenImageUploadsEnabled,
  verifyStoredTokenImageUrl,
} from "@/lib/tokenImageStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const limiter = new SlidingWindowIpRateLimiter(30, 10 * 60_000, 2_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...HEADERS, ...extra } });
}

/** Re-reads the uploaded file, checks type, size and content hash, and returns the https URL for the launch form. */
export async function POST(request: NextRequest) {
  if (!tokenImageUploadsEnabled()) return json({ error: "Image uploads aren't available." }, 404);
  const missing = tokenImageConfigError();
  if (missing) return json({ error: missing }, 503);
  if (!isSameSiteRequest(request.headers)) return json({ error: "Uploads must come from this site." }, 403);
  const limit = limiter.allow(extractClientIp(request.headers));
  if (!limit.allowed) {
    return json({ error: "Too many image uploads. Wait a bit and try again." }, 429, {
      "Retry-After": String(limit.retryAfterSec ?? 600),
    });
  }

  const read = await readLimitedText(request, 4_096);
  if (!read.ok) return json({ error: "The upload couldn't be read. Try again." }, read.status);
  let url = "";
  try {
    const body = JSON.parse(read.text) as { url?: unknown };
    url = typeof body.url === "string" ? body.url : "";
  } catch {
    return json({ error: "The upload couldn't be read. Try again." }, 400);
  }

  try {
    const verified = await verifyStoredTokenImageUrl(getTokenImageStore()!, url);
    return json({ url: verified.url });
  } catch (err) {
    if (err instanceof TokenImageError) return json({ error: err.message }, err.status);
    return json({ error: "The image couldn't be saved. Try again." }, 502);
  }
}
