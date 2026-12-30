import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress } from "viem";
import {
  CommentValidationError,
  getDefaultCommentStore,
  verifyAndStoreComment,
  type CommentSubmission,
} from "@/lib/comments";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import { isHiddenExploreToken, isImpersonationToken } from "@/lib/config";
import { getLaunchSnapshot } from "@/lib/snapshotCache";

/** Impersonation tokens have no public token page, so they take no comments. Unknown tokens are left to the usual checks. */
async function isImpersonationAddress(address: string): Promise<boolean> {
  if (isImpersonationToken({ address })) return true;
  try {
    const snapshot = await getLaunchSnapshot("mainnet");
    const row = snapshot.tokens.find((token) => token.address.toLowerCase() === address.toLowerCase());
    return row ? isImpersonationToken(row) : false;
  } catch {
    return false;
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 8192;
const COMMENT_POST_RATE_LIMIT = 30;
const COMMENT_POST_WINDOW_MS = 60_000;
const commentPostRateLimiter = new SlidingWindowIpRateLimiter(COMMENT_POST_RATE_LIMIT, COMMENT_POST_WINDOW_MS, 2_000);

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: NextRequest) {
  const tokenParam = request.nextUrl.searchParams.get("token");
  if (!tokenParam || !isAddress(tokenParam)) {
    return NextResponse.json(
      { error: "Missing or invalid token address" },
      { status: 400, headers: SECURITY_HEADERS },
    );
  }

  const limitParam = Number(request.nextUrl.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(Math.floor(limitParam), 100)) : 50;
  const tokenAddress = getAddress(tokenParam);
  if (isHiddenExploreToken(tokenAddress) || (await isImpersonationAddress(tokenAddress))) {
    return NextResponse.json({ error: "Token not found" }, { status: 404, headers: SECURITY_HEADERS });
  }

  try {
    const store = getDefaultCommentStore();
    const comments = await store.list(tokenAddress, limit);
    return NextResponse.json(
      { token: tokenAddress, comments },
      { status: 200, headers: SECURITY_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load comments" },
      { status: 500, headers: SECURITY_HEADERS },
    );
  }
}

export async function POST(request: NextRequest) {
  const ip = extractClientIp(request.headers);
  const limit = commentPostRateLimiter.allow(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many comment requests. Please wait a moment." },
      { status: 429, headers: { ...SECURITY_HEADERS, "Retry-After": String(limit.retryAfterSec ?? 60) } },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return NextResponse.json(
      { error: "Request body too large" },
      { status: 413, headers: SECURITY_HEADERS },
    );
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json(
      { error: "Unable to read request body" },
      { status: 400, headers: SECURITY_HEADERS },
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_REQUEST_BYTES) {
    return NextResponse.json(
      { error: "Request body too large" },
      { status: 413, headers: SECURITY_HEADERS },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: SECURITY_HEADERS },
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: SECURITY_HEADERS },
    );
  }
  const payload = parsed as CommentSubmission;
  // Internal pre-launch verification tokens have no public token page, so they take no comments.
  if (
    typeof payload.tokenAddress === "string" &&
    (isHiddenExploreToken(payload.tokenAddress) || (await isImpersonationAddress(payload.tokenAddress)))
  ) {
    return NextResponse.json({ error: "Token not found" }, { status: 404, headers: SECURITY_HEADERS });
  }

  try {
    const comment = await verifyAndStoreComment(payload);
    return NextResponse.json(
      { comment },
      { status: 201, headers: SECURITY_HEADERS },
    );
  } catch (error) {
    if (error instanceof CommentValidationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: SECURITY_HEADERS },
      );
    }
    return NextResponse.json(
      { error: "Failed to verify or store comment" },
      { status: 500, headers: SECURITY_HEADERS },
    );
  }
}
