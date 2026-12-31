import { NextRequest, NextResponse } from "next/server";
import { isSameSiteRequest, readLimitedBody } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import { TOKEN_IMAGE_MAX_BYTES, parseTokenImagePath } from "@/lib/tokenImage";
import {
  TokenImageError,
  getTokenImageStore,
  saveTokenImage,
  tokenImageConfigError,
  tokenImageUploadsEnabled,
} from "@/lib/tokenImageStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Short burst only. A person launching normally stays well under this. */
const TOKEN_IMAGE_BURST_LIMIT = 20;
const TOKEN_IMAGE_BURST_WINDOW_MS = 60_000;
const burstLimiter = new SlidingWindowIpRateLimiter(TOKEN_IMAGE_BURST_LIMIT, TOKEN_IMAGE_BURST_WINDOW_MS, 2_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const TOKEN_IMAGE_SLOW_DOWN = "Slow down, try again in a few seconds.";

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...HEADERS, ...extra } });
}

function unavailable() {
  const missing = tokenImageConfigError();
  return json({ error: missing || "Image uploads aren't available." }, 503);
}

/** Tells the launch form whether the file picker is on, and looks up an image that is already stored. */
export async function GET(request: NextRequest) {
  if (!tokenImageUploadsEnabled()) return json({ picker: false });
  const missing = tokenImageConfigError();
  const pathname = request.nextUrl.searchParams.get("pathname") || "";
  if (!pathname) return json({ picker: true, configured: !missing, error: missing || undefined });
  if (missing) return unavailable();
  if (!parseTokenImagePath(pathname)) return json({ error: "That isn't a token image path." }, 400);
  try {
    const found = await getTokenImageStore()!.head(pathname);
    return found ? json({ exists: true, url: found.url }) : json({ exists: false });
  } catch {
    return json({ error: "The image store couldn't be reached. Try again." }, 502);
  }
}

/**
 * Accepts the image bytes, checks type, size and pixels on the server, and only then stores a public file.
 * The browser never receives a token that can write to the public store.
 */
export async function POST(request: NextRequest) {
  if (!tokenImageUploadsEnabled()) return json({ error: "Image uploads aren't available." }, 404);
  if (tokenImageConfigError()) return unavailable();
  if (!isSameSiteRequest(request.headers)) return json({ error: "Uploads must come from this site." }, 403);

  const limit = burstLimiter.allow(extractClientIp(request.headers));
  if (!limit.allowed) {
    return json({ error: TOKEN_IMAGE_SLOW_DOWN }, 429, {
      "Retry-After": String(limit.retryAfterSec ?? 5),
    });
  }

  const read = await readLimitedBody(request, TOKEN_IMAGE_MAX_BYTES);
  if (!read.ok) {
    return read.status === 413
      ? json({ error: "That file is over 4 MB. Use a smaller image." }, 413)
      : json({ error: "The upload couldn't be read. Try again." }, 400);
  }

  try {
    const saved = await saveTokenImage(getTokenImageStore()!, read.bytes);
    return json({ url: saved.url });
  } catch (err) {
    if (err instanceof TokenImageError) return json({ error: err.message }, err.status);
    return json({ error: "The image couldn't be saved. Try again." }, 502);
  }
}
