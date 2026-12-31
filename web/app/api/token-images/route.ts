import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextRequest, NextResponse } from "next/server";
import { isSameSiteRequest } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import { TOKEN_IMAGE_MAX_BYTES, TOKEN_IMAGE_TYPES, parseTokenImagePath } from "@/lib/tokenImage";
import {
  TokenImageError,
  getTokenImageStore,
  tokenImageBlobToken,
  tokenImageConfigError,
  tokenImageUploadsEnabled,
} from "@/lib/tokenImageStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const limiter = new SlidingWindowIpRateLimiter(20, 10 * 60_000, 2_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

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

/** Issues a client upload token for one content-hash path. The private moderation Blob token is never used. */
export async function POST(request: NextRequest) {
  if (!tokenImageUploadsEnabled()) return json({ error: "Image uploads aren't available." }, 404);
  const token = tokenImageBlobToken();
  if (!token) return unavailable();
  if (!isSameSiteRequest(request.headers)) return json({ error: "Uploads must come from this site." }, 403);

  const limit = limiter.allow(extractClientIp(request.headers));
  if (!limit.allowed) {
    return json({ error: "Too many image uploads. Wait a bit and try again." }, 429, {
      "Retry-After": String(limit.retryAfterSec ?? 600),
    });
  }

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return json({ error: "The upload couldn't be read. Try again." }, 400);
  }

  try {
    const result = await handleUpload({
      body,
      request,
      token,
      onBeforeGenerateToken: async (pathname) => {
        if (!parseTokenImagePath(pathname)) throw new TokenImageError("That isn't a token image path.", 400);
        return {
          allowedContentTypes: [...TOKEN_IMAGE_TYPES],
          maximumSizeInBytes: TOKEN_IMAGE_MAX_BYTES,
          addRandomSuffix: false,
          allowOverwrite: false,
          cacheControlMaxAge: 60 * 60 * 24 * 30,
          tokenPayload: pathname,
        };
      },
    });
    return json(result);
  } catch (err) {
    if (err instanceof TokenImageError) return json({ error: err.message }, err.status);
    const message = err instanceof Error ? err.message : "";
    if (/content type|too large|maximum size/i.test(message)) {
      return json({ error: /too large|maximum size/i.test(message) ? "That file is over 4 MB. Use a smaller image." : "Use a PNG, JPG, WebP or GIF image." }, 415);
    }
    return json({ error: "The image couldn't be uploaded. Try again." }, 400);
  }
}
