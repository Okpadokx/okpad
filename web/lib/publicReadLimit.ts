import { extractClientIp, SlidingWindowIpRateLimiter } from "./rpcGuard.ts";

/** Per-visitor caps for public reads that rebuild from chain on a cache miss. */
export const SNAPSHOT_READ_LIMIT = 60;
export const METRICS_READ_LIMIT = 20;
export const SPARKLINE_READ_LIMIT = 30;
export const TOKEN_READ_LIMIT = 60;
export const MARKET_READ_LIMIT = 60;
export const PUBLIC_READ_WINDOW_MS = 60_000;

export function makePublicReadLimiter(max: number): SlidingWindowIpRateLimiter {
  return new SlidingWindowIpRateLimiter(max, PUBLIC_READ_WINDOW_MS, 5_000);
}

export function publicReadDenied(request: { headers: Headers }, limiter: SlidingWindowIpRateLimiter): Response | null {
  const limit = limiter.allow(extractClientIp(request.headers));
  if (limit.allowed) return null;
  return Response.json(
    { error: "Too many requests" },
    { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(limit.retryAfterSec ?? 30), "X-Content-Type-Options": "nosniff" } },
  );
}
