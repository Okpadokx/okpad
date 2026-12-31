import { NextResponse } from "next/server";
import { getAddress, verifyMessage, type Hex } from "viem";

/** Off unless NEXT_PUBLIC_XLAUNCH=on. Verifies the signed link message. Does not send a transaction. */
export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_XLAUNCH !== "on") {
    return NextResponse.json({ ok: false, reason: "X launch is off." }, { status: 404 });
  }
  const body = (await request.json()) as { xUserId?: string; wallet?: string; signature?: string };
  const xUserId = (body.xUserId || "").trim();
  if (!xUserId || !body.wallet || !body.signature) {
    return NextResponse.json({ ok: false, reason: "X user id, wallet and signature are required." }, { status: 400 });
  }
  let wallet: `0x${string}`;
  try {
    wallet = getAddress(body.wallet);
  } catch {
    return NextResponse.json({ ok: false, reason: "Wallet address is not valid." }, { status: 400 });
  }
  const message = `OKPad X launch claim\nX user: ${xUserId}\nWallet: ${wallet}`;
  const valid = await verifyMessage({ address: wallet, message, signature: body.signature as Hex });
  if (!valid) return NextResponse.json({ ok: false, reason: "Signature does not match that wallet." }, { status: 400 });
  return NextResponse.json({ ok: true, xUserId, wallet });
}
