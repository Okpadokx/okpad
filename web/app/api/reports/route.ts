import { NextRequest, NextResponse } from "next/server";
import { buildReport, getModerationStore, ModerationError } from "@/lib/moderation";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import { isHiddenExploreToken } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new SlidingWindowIpRateLimiter(5, 10 * 60_000, 2_000);
const perTokenLimiter = new SlidingWindowIpRateLimiter(1, 10 * 60_000, 4_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Public status so the Report button can say when reports cannot be stored. */
export async function GET() {
  return NextResponse.json({ storageConfigured: getModerationStore() !== null }, { headers: HEADERS });
}

export async function POST(request: NextRequest) {
  const ip = extractClientIp(request.headers);
  if (!limiter.allow(ip).allowed) {
    return NextResponse.json({ error: "Too many reports. Try again later." }, { status: 429, headers: HEADERS });
  }
  const store = getModerationStore();
  if (!store) {
    return NextResponse.json(
      { error: "Reports cannot be saved yet because report storage is not set up." },
      { status: 503, headers: HEADERS },
    );
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 4096) return NextResponse.json({ error: "Report too large" }, { status: 413, headers: HEADERS });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: HEADERS });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: HEADERS });
  }
  try {
    const report = buildReport(body as { tokenAddress: unknown; reason: unknown });
    if (isHiddenExploreToken(report.tokenAddress)) {
      return NextResponse.json({ error: "Token not found" }, { status: 404, headers: HEADERS });
    }
    if (!perTokenLimiter.allow(`${ip}:${report.tokenAddress.toLowerCase()}`).allowed) {
      return NextResponse.json(
        { error: "You already reported this token recently. Try again later." },
        { status: 429, headers: HEADERS },
      );
    }
    await store.addReport(report);
    return NextResponse.json({ ok: true, id: report.id }, { status: 201, headers: HEADERS });
  } catch (error) {
    if (error instanceof ModerationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    return NextResponse.json({ error: "Could not save the report" }, { status: 500, headers: HEADERS });
  }
}
