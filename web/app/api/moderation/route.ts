import { NextRequest, NextResponse } from "next/server";
import {
  clearOwnerHiddenCache,
  getModerationStore,
  ModerationError,
  readOwnerHiddenTokens,
  verifyOwnerRequest,
} from "@/lib/moderation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Public: which tokens the owner hid, and whether storage is configured. */
export async function GET() {
  const hidden = [...(await readOwnerHiddenTokens())];
  return NextResponse.json({ hidden, storageConfigured: getModerationStore() !== null }, { headers: HEADERS });
}

/** Owner-only: hide, unhide, or list reports. Requires a signature from the owner wallet. */
export async function POST(request: NextRequest) {
  const store = getModerationStore();
  if (!store) {
    return NextResponse.json(
      { error: "Moderation storage is not set up, so hidden tokens and reports cannot be saved." },
      { status: 503, headers: HEADERS },
    );
  }
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 4096) return NextResponse.json({ error: "Request too large" }, { status: 413, headers: HEADERS });
    const parsed = JSON.parse(text);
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
    clearOwnerHiddenCache();
    return NextResponse.json({ ok: true, hidden: await store.listHidden() }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof ModerationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    return NextResponse.json({ error: "Moderation request failed" }, { status: 500, headers: HEADERS });
  }
}
