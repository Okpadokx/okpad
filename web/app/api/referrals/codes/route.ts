import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import { ZERO_ADDRESS } from "@/lib/config";
import { buildReferralCodeSignMessage, validateCustomReferralCode } from "@/lib/referralCodes";
import { getReferralCodeStore } from "@/lib/referralCodeStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 4096;
const SIGNATURE_WINDOW_MS = 10 * 60 * 1000;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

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
      if (!checked.ok) return json({ error: "Referral code not found" }, 404);
      const address = await store.getByCode(checked.code);
      if (!address) return json({ error: "Referral code not found" }, 404);
      return json({ code: checked.code, address });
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
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_REQUEST_BYTES) return json({ error: "Request too large" }, 413);

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_REQUEST_BYTES) {
    return json({ error: "Request too large" }, 413);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText) as unknown;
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
