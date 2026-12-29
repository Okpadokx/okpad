import { NextRequest, NextResponse } from "next/server";
import type { Address } from "viem";
import { buildReport, getModerationStore, ModerationError } from "@/lib/moderation";
import { isHiddenExploreToken } from "@/lib/config";
import { ALL_SUITES } from "@/lib/suites";
import { withDeadline } from "@/lib/deadline";
import { isFactoryToken } from "@/lib/knownToken";
import { reporterKeyFor } from "@/lib/reporterKey";
import type { ReportOutcome } from "@/lib/reportPolicy";
import { getPublicClient } from "@/lib/rpc";
import { extractClientIp } from "@/lib/rpcGuard";
import { SharedRateLimiter } from "@/lib/sharedRateLimit";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new SharedRateLimiter("reports", 5, 10 * 60_000);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const SNAPSHOT_DEADLINE_MS = 2_500;

const REFUSED: Record<Exclude<ReportOutcome, "saved">, { error: string; status: number }> = {
  duplicate: { error: "You already reported this token today. Your earlier report is saved.", status: 409 },
  "token-full": { error: "This token already has many reports waiting for review, so this one was not added.", status: 409 },
  "reporter-full": { error: "You reached today's report limit. Try again tomorrow.", status: 429 },
};

/** True or false when OKPad knows; null when the chain could not be read. */
async function isLaunchedToken(token: Address): Promise<boolean | null> {
  const listed = await withDeadline(readCachedLaunchSnapshotFull("mainnet"), SNAPSHOT_DEADLINE_MS).catch(() => null);
  if (listed?.tokens.some((t) => t.address.toLowerCase() === token.toLowerCase())) return true;
  return isFactoryToken(getPublicClient("mainnet"), token, ALL_SUITES.map((suite) => suite.factory));
}

/** Public status so the Report button can say when reports cannot be stored. */
export async function GET() {
  return NextResponse.json({ storageConfigured: getModerationStore() !== null }, { headers: HEADERS });
}

export async function POST(request: NextRequest) {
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
