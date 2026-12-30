import { NextRequest, NextResponse } from "next/server";
import { hiddenTokensChanged, readHiddenTokensShared } from "@/lib/hiddenListCache";
import { getModerationStore, ModerationError, verifyOwnerRequest } from "@/lib/moderation";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const limiter = new SlidingWindowIpRateLimiter(30, 60_000, 2_000);

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Public: which tokens the owner hid, and whether storage is configured. */
export async function GET() {
  const hidden = [...(await readHiddenTokensShared())];
  return NextResponse.json({ hidden, storageConfigured: getModerationStore() !== null }, {
    headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=10" },
  });
}

/** Owner-only: hide, unhide, or list reports. Requires a signature from the owner wallet. */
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
      { error: "Moderation storage is not set up, so hidden tokens and reports cannot be saved." },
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
    const { action, tokenAddress } = await verifyOwnerRequest(
      {
        action: body.action,
        tokenAddress: body.tokenAddress,
        timestamp: body.timestamp,
        nonce: body.nonce,
        signature: body.signature,
      },
      store,
    );
    if (action === "list") {
      const [reports, hidden] = await Promise.all([store.listReports(200), store.listHidden()]);
      return NextResponse.json({ reports, hidden }, { headers: HEADERS });
    }
    await store.setHidden(tokenAddress!, action === "hide");
    hiddenTokensChanged();
    return NextResponse.json({ ok: true, hidden: await store.listHidden() }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof ModerationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    return NextResponse.json({ error: "Moderation request failed" }, { status: 500, headers: HEADERS });
  }
}
