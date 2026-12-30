import { NextRequest, NextResponse } from "next/server";
import { buildReport, getModerationStore, ModerationError } from "@/lib/moderation";
import { isHiddenExploreToken } from "@/lib/config";
import { isLaunchedToken } from "@/lib/launchedToken";
import { reporterKeyFor } from "@/lib/reporterKey";
import type { ReportOutcome } from "@/lib/reportPolicy";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp } from "@/lib/rpcGuard";
import { SharedRateLimiter } from "@/lib/sharedRateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const limiter = new SharedRateLimiter("reports", 5, 10 * 60_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
/** Every stored report costs storage operations, so all visitors together have a limit too. */
const everyone = new SharedRateLimiter("reports-all", 40, 60 * 60_000);

const REFUSED: Record<Exclude<ReportOutcome, "saved">, { error: string; status: number }> = {
  duplicate: { error: "You already reported this token today. Your earlier report is saved.", status: 409 },
  "token-full": { error: "This token already has many reports waiting for review, so this one was not added.", status: 409 },
  "reporter-full": { error: "You reached today's report limit. Try again tomorrow.", status: 429 },
};

/** Public status so the Report button can say when reports cannot be stored. */
export async function GET() {
  return NextResponse.json({ storageConfigured: getModerationStore() !== null }, {
    headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=300" },
  });
}

export async function POST(request: NextRequest) {
  if (!isSameSiteRequest(request.headers)) {
    return NextResponse.json({ error: "Reports must come from this site." }, { status: 403, headers: HEADERS });
  }
  const reporterKey = reporterKeyFor(extractClientIp(request.headers));
  if (!(await limiter.allow(reporterKey))) {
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
    const read = await readLimitedText(request, 4096);
    if (!read.ok) return NextResponse.json({ error: "Report too large" }, { status: read.status, headers: HEADERS });
    body = JSON.parse(read.text);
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
    const launched = await isLaunchedToken(report.tokenAddress);
    if (launched === false) {
      return NextResponse.json({ error: "This address is not a token launched on OKPad." }, { status: 404, headers: HEADERS });
    }
    if (launched === null) {
      return NextResponse.json(
        { error: "Could not check this token on X Layer. Nothing was saved. Try again in a minute." },
        { status: 503, headers: HEADERS },
      );
    }
    if (!(await everyone.allow("all"))) {
      return NextResponse.json({ error: "Reports are busy right now. Try again in an hour." }, { status: 429, headers: HEADERS });
    }
    const outcome = await store.addReport(report, reporterKey);
    if (outcome !== "saved") {
      const refused = REFUSED[outcome];
      return NextResponse.json({ error: refused.error }, { status: refused.status, headers: HEADERS });
    }
    return NextResponse.json({ ok: true, id: report.id }, { status: 201, headers: HEADERS });
  } catch (error) {
    if (error instanceof ModerationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    return NextResponse.json({ error: "Could not save the report" }, { status: 500, headers: HEADERS });
  }
}
