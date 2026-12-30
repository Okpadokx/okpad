import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress } from "viem";
import {
  CommentValidationError,
  commentsArePermanent,
  commentsChanged,
  readComments,
  verifyAndStoreComment,
  type CommentSubmission,
} from "@/lib/comments";
import { isLaunchedToken } from "@/lib/launchedToken";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp } from "@/lib/rpcGuard";
import { SharedRateLimiter } from "@/lib/sharedRateLimit";
import { isHiddenExploreToken, isImpersonationToken } from "@/lib/config";
import { findToken, readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

/** Impersonation tokens have no public token page, so they take no comments. Unknown tokens are left to the usual checks. */
async function isImpersonationAddress(address: string): Promise<boolean> {
  if (isImpersonationToken({ address })) return true;
  try {
    const snapshot = await readCachedLaunchSnapshotFull("mainnet");
    const row = snapshot.tokens.find((token) => token.address.toLowerCase() === address.toLowerCase());
    return row ? isImpersonationToken(row) : false;
  } catch {
    return false;
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_REQUEST_BYTES = 8192;
const COMMENT_POST_RATE_LIMIT = 10;
const COMMENT_POST_WINDOW_MS = 60_000;
const commentPostRateLimiter = new SharedRateLimiter("comments", COMMENT_POST_RATE_LIMIT, COMMENT_POST_WINDOW_MS);

/** New wallets are free, so limits per wallet or address do not stop a spammer with many of both. */
const tokenLimiter = new SharedRateLimiter("comments-token", 30, 10 * 60_000);
const everyone = new SharedRateLimiter("comments-all", 600, 60 * 60_000);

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
    // Made-up addresses stop here, before they cost a storage read.
    const { snapshot, check } = await findToken("mainnet", tokenAddress);
    if (!snapshot.token) {
      return NextResponse.json(
        { error: check === "unsure" ? "Could not check this token. Try again in a minute" : "Token not found" },
        { status: check === "unsure" ? 503 : 404, headers: SECURITY_HEADERS },
      );
    }
    const comments = await readComments(tokenAddress, limit);
    return NextResponse.json(
      { token: tokenAddress, comments, permanent: commentsArePermanent() },
      { status: 200, headers: { ...SECURITY_HEADERS, "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=30" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load comments" },
      { status: 500, headers: SECURITY_HEADERS },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isSameSiteRequest(request.headers)) {
    return NextResponse.json({ error: "Comments must come from this site" }, { status: 403, headers: SECURITY_HEADERS });
  }
  if (!(await commentPostRateLimiter.allow(extractClientIp(request.headers)))) {
    return NextResponse.json(
      { error: "Too many comment requests. Please wait a moment." },
      { status: 429, headers: { ...SECURITY_HEADERS, "Retry-After": "60" } },
    );
  }

  const read = await readLimitedText(request, MAX_REQUEST_BYTES);
  if (!read.ok) {
    return NextResponse.json(
      { error: read.status === 413 ? "Request body too large" : "Unable to read request body" },
      { status: read.status, headers: SECURITY_HEADERS },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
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
    if (typeof payload.tokenAddress === "string" && isAddress(payload.tokenAddress)) {
      const launched = await isLaunchedToken(getAddress(payload.tokenAddress));
      if (launched === false) {
        return NextResponse.json({ error: "This address is not a token launched on OKPad" }, { status: 404, headers: SECURITY_HEADERS });
      }
      if (launched === null) {
        return NextResponse.json({ error: "Could not check this token. Try again in a minute" }, { status: 503, headers: SECURITY_HEADERS });
      }
    }
    const comment = await verifyAndStoreComment(payload, undefined, async () => {
      if (!(await tokenLimiter.allow(String(payload.tokenAddress).toLowerCase())) || !(await everyone.allow("all"))) {
        throw new CommentValidationError("This token gets many comments right now. Try again in a few minutes.", 429);
      }
    });
    commentsChanged(comment.tokenAddress);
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
