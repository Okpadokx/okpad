import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import { ZERO_ADDRESS } from "@/lib/config";
import { buildReferralCodeSignMessage, validateCustomReferralCode } from "@/lib/referralCodes";
import { getReferralCodeStore, referralCodeStoreIsShared } from "@/lib/referralCodeStore";
import { isSameSiteRequest, readLimitedText } from "@/lib/requestGuard";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_REQUEST_BYTES = 4096;
const SIGNATURE_WINDOW_MS = 10 * 60 * 1000;
const REFERRAL_WRITE_RATE_LIMIT = 30;
const REFERRAL_WRITE_WINDOW_MS = 60_000;
const MAX_USED_SIGNATURES = 5_000;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const writeRateLimiter = new SlidingWindowIpRateLimiter(REFERRAL_WRITE_RATE_LIMIT, REFERRAL_WRITE_WINDOW_MS, 2_000);
const usedSignatures = new Map<string, number>();

function consumeReferralSignature(key: string, nowMs = Date.now()): boolean {
  for (const [k, expires] of usedSignatures) {
    if (expires <= nowMs) usedSignatures.delete(k);
  }
  if (usedSignatures.has(key)) return false;
  while (usedSignatures.size >= MAX_USED_SIGNATURES) {
    const oldest = usedSignatures.keys().next().value;
    if (!oldest) break;
    usedSignatures.delete(oldest);
  }
  usedSignatures.set(key, nowMs + SIGNATURE_WINDOW_MS);
  return true;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: HEADERS });
}

function normalizeAddress(raw: unknown): Address | null {
  if (typeof raw !== "string" || !isAddress(raw.trim())) return null;
  const checksummed = getAddress(raw.trim());
  return checksummed.toLowerCase() === ZERO_ADDRESS ? null : checksummed;
}

export async function GET(request: NextRequest) {
  const codeParam = request.nextUrl.searchParams.get("code");
  const addressParam = request.nextUrl.searchParams.get("address");
  const store = getReferralCodeStore();

  try {
    if (codeParam !== null) {
      const checked = validateCustomReferralCode(codeParam);
      // An unknown code is a normal answer, not a failed request: anyone can open a link with a wrong one.
      if (!checked.ok) return json({ code: null, address: null });
      return json({ code: checked.code, address: (await store.getByCode(checked.code)) ?? null });
    }
    if (addressParam !== null) {
      const address = normalizeAddress(addressParam);
      if (!address) return json({ error: "Invalid wallet address" }, 400);
      const code = await store.getByAddress(address);
      return json({ address, code });
    }
    return json({ error: "Pass ?code= or ?address=" }, 400);
  } catch {
    return json({ error: "Could not read referral codes" }, 500);
  }
}

export async function POST(request: NextRequest) {
  if (!isSameSiteRequest(request.headers)) return json({ error: "Requests must come from this site." }, 403);
  const ip = extractClientIp(request.headers);
  const limit = writeRateLimiter.allow(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { ...HEADERS, "Retry-After": String(limit.retryAfterSec ?? 60) } },
    );
  }

  // Without shared storage a code would be gone with this server, and links made with it would point nowhere.
  if (process.env.NODE_ENV === "production" && !referralCodeStoreIsShared()) {
    return json({ error: "Custom codes can't be saved yet. Your link works with your wallet address." }, 503);
  }

  const read = await readLimitedText(request, MAX_REQUEST_BYTES);
  if (!read.ok) return json({ error: read.status === 413 ? "Request too large" : "Invalid request" }, read.status);

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(read.text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "Invalid request" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  const address = normalizeAddress(body.address);
  if (!address) return json({ error: "Invalid wallet address" }, 400);

  let code: string | null = null;
  if (body.code !== null && body.code !== undefined && body.code !== "") {
    if (typeof body.code !== "string") return json({ error: "Invalid code" }, 400);
    const checked = validateCustomReferralCode(body.code);
    if (!checked.ok) return json({ error: checked.error }, 400);
    code = checked.code;
  }

  const issuedAt = Number(body.issuedAt);
  if (!Number.isSafeInteger(issuedAt) || Math.abs(Date.now() - issuedAt) > SIGNATURE_WINDOW_MS) {
    return json({ error: "Signature expired. Please try again." }, 400);
  }
  const signature = typeof body.signature === "string" ? body.signature : "";
  if (!/^0x[0-9a-fA-F]+$/.test(signature)) return json({ error: "Missing wallet signature" }, 401);

  try {
    const valid = await verifyMessage({
      address,
      message: buildReferralCodeSignMessage({ address, code, issuedAt }),
      signature: signature as Hex,
    });
    if (!valid) return json({ error: "Wallet signature did not match" }, 401);
  } catch {
    return json({ error: "Wallet signature did not match" }, 401);
  }

  const replayKey = `${address.toLowerCase()}:${issuedAt}:${signature.toLowerCase()}`;
  if (!consumeReferralSignature(replayKey)) {
    return json({ error: "This wallet signature has already been used. Please sign again." }, 409);
  }

  const store = getReferralCodeStore();
  try {
    if (code === null) {
      await store.release(address);
      return json({ address, code: null });
    }
    const result = await store.claim(code, address);
    if (!result.ok) return json({ error: `"${code}" is already taken. Please pick another code.` }, 409);
    return json({ address, code });
  } catch {
    return json({ error: "Could not save referral code" }, 500);
  }
}
