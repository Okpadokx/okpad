import { NextResponse } from "next/server";
import { getAddress, verifyMessage, type Hex } from "viem";
import { checkMessage } from "@/lib/txGuard";
import { xlaunchClaimMessage } from "@/lib/xlaunchClaim";
import { getXlaunchClaimStore } from "@/lib/xlaunchClaimStore";

const MISSING_STORAGE = "Claim storage is not available. No wallet was linked.";

/** Off unless NEXT_PUBLIC_XLAUNCH=on. Saves the signed wallet link. Does not send a transaction. */
export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_XLAUNCH !== "on") {
    return NextResponse.json({ ok: false, reason: "X launch is off." }, { status: 404 });
  }
  const store = getXlaunchClaimStore();
  if (!store) {
    return NextResponse.json({ ok: false, reason: MISSING_STORAGE }, { status: 503 });
  }
  let body: { xUserId?: string; wallet?: string; issuedAt?: number; signature?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, reason: "X user id, wallet, time and signature are required." }, { status: 400 });
  }
  const xUserId = (body.xUserId || "").trim();
  if (!xUserId || !body.wallet || !body.signature || typeof body.issuedAt !== "number") {
    return NextResponse.json({ ok: false, reason: "X user id, wallet, time and signature are required." }, { status: 400 });
  }
  let wallet: `0x${string}`;
  try {
    wallet = getAddress(body.wallet);
  } catch {
    return NextResponse.json({ ok: false, reason: "Wallet address is not valid." }, { status: 400 });
  }
  const message = xlaunchClaimMessage(xUserId, wallet, body.issuedAt);
  try {
    checkMessage(message);
  } catch {
    return NextResponse.json({ ok: false, reason: "That signed message is not one OKPad accepts." }, { status: 400 });
  }
  const valid = await verifyMessage({ address: wallet, message, signature: body.signature as Hex });
  if (!valid) return NextResponse.json({ ok: false, reason: "Signature does not match that wallet." }, { status: 400 });
  try {
    await store.save({ xUserId, wallet, issuedAt: body.issuedAt });
    const saved = await store.get(xUserId);
    if (!saved || saved.wallet.toLowerCase() !== wallet.toLowerCase()) {
      return NextResponse.json({ ok: false, reason: MISSING_STORAGE }, { status: 503 });
    }
  } catch {
    return NextResponse.json({ ok: false, reason: MISSING_STORAGE }, { status: 503 });
  }
  return NextResponse.json({ ok: true, xUserId, wallet });
}
