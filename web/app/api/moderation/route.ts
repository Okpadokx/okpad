import { NextRequest, NextResponse } from "next/server";
import { hiddenTokensChanged, readHiddenTokensShared } from "@/lib/hiddenListCache";
import { getModerationStore, ModerationError, verifyOwnerRequest } from "@/lib/moderation";
import { ArtworkError, blockArtwork, getArtworkStore } from "@/lib/artwork";
import { removeStoredComment } from "@/lib/comments";
import { withDeadline } from "@/lib/deadline";
import { isOfficialToken, officialTokenKnown } from "@/lib/impersonation";
import { parseSiteControl } from "@/lib/siteControl";
import { saveSiteControl } from "@/lib/siteControlStore";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const limiter = new SlidingWindowIpRateLimiter(30, 60_000, 2_000);

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function parseDetail(detail: string): object {
  try {
    const parsed: unknown = JSON.parse(detail);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Public: which tokens the owner hid, and whether storage is configured. */
export async function GET() {
  // Reading the token list first tells a new server which token is the official one, so it is never in this list.
  if (!officialTokenKnown()) await withDeadline(readCachedLaunchSnapshotFull("mainnet"), 3_000).catch(() => null);
  const hidden = [...(await readHiddenTokensShared())];
  return NextResponse.json({ hidden, storageConfigured: getModerationStore() !== null }, {
    headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=10" },
  });
}

/** Owner-only: hide or show a token, read reports, set the emergency switch, remove a comment or an image. */
export async function POST(request: NextRequest) {
  if (!isSameSiteRequest(request.headers)) {
    return NextResponse.json({ error: "Requests must come from this site" }, { status: 403, headers: HEADERS });
  }
  if (!limiter.allow(extractClientIp(request.headers)).allowed) {
    return NextResponse.json({ error: "Too many requests. Please wait a moment." }, { status: 429, headers: HEADERS });
  }
  const store = getModerationStore();
  if (!store) {
    return NextResponse.json(
      { error: "Moderation storage is not set up, so nothing can be saved here. In Vercel, set OKPAD_SITE_CONTROL instead and redeploy." },
      { status: 503, headers: HEADERS },
    );
  }
  let body: Record<string, unknown>;
  try {
    const read = await readLimitedText(request, 4096);
    if (!read.ok) return NextResponse.json({ error: "Request too large" }, { status: read.status, headers: HEADERS });
    const parsed = JSON.parse(read.text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: HEADERS });
  }
  try {
    const { action, tokenAddress, detail } = await verifyOwnerRequest(
      {
        action: body.action,
        tokenAddress: body.tokenAddress,
        timestamp: body.timestamp,
        nonce: body.nonce,
        signature: body.signature,
        detail: body.detail,
      },
      store,
    );
    if (action === "list") {
      const [reports, hidden] = await Promise.all([store.listReports(200), store.listHidden()]);
      return NextResponse.json({ reports, hidden }, { headers: HEADERS });
    }
    if (action === "site-control") {
      const control = parseSiteControl({ ...parseDetail(detail), updatedAt: body.timestamp });
      if (!control) throw new ModerationError("Those site settings can't be read");
      if (!(await saveSiteControl(control))) throw new ModerationError("A newer change is already saved. Load the page again.", 409);
      return NextResponse.json({ ok: true, control }, { headers: HEADERS });
    }
    if (action === "remove-comment") {
      if (!(await removeStoredComment(tokenAddress!, detail))) throw new ModerationError("That comment was not found", 404);
      return NextResponse.json({ ok: true }, { headers: HEADERS });
    }
    if (action === "block-image") {
      const images = getArtworkStore();
      if (!images) throw new ModerationError("Image storage is not set up", 503);
      await blockArtwork(images, detail);
      return NextResponse.json({ ok: true }, { headers: HEADERS });
    }
    if (action === "hide") {
      // Loading the list also tells this server which token is the official one.
      await readCachedLaunchSnapshotFull("mainnet").catch(() => null);
      if (isOfficialToken(tokenAddress)) throw new ModerationError("This is the official OKPad token, so it can't be hidden", 409);
    }
    await store.setHidden(tokenAddress!, action === "hide");
    hiddenTokensChanged();
    return NextResponse.json({ ok: true, hidden: await store.listHidden() }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof ModerationError || error instanceof ArtworkError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    return NextResponse.json({ error: "Moderation request failed" }, { status: 500, headers: HEADERS });
  }
}
