import { getAddress, verifyMessage, type Address, type Hex } from "viem";
import type { PendingClaim, XLaunchStore } from "./store.js";

export function claimMessage(xUserId: string, wallet: string, issuedAt = Date.now()): string {
  return [
    "OKPad X launch claim",
    "Domain: okpad.family",
    `X user: ${xUserId}`,
    `Wallet: ${getAddress(wallet)}`,
    `Issued at: ${issuedAt}`,
  ].join("\n");
}

export async function linkWallet(
  store: XLaunchStore,
  input: { xUserId: string; wallet: string; signature: Hex; issuedAt?: number },
): Promise<{ ok: true; wallet: Address } | { ok: false; reason: string }> {
  let wallet: Address;
  try {
    wallet = getAddress(input.wallet);
  } catch {
    return { ok: false, reason: "Wallet address is not valid." };
  }
  const issuedAt = input.issuedAt ?? Date.now();
  if (!Number.isInteger(issuedAt) || Math.abs(Date.now() - issuedAt) > 5 * 60_000) {
    return { ok: false, reason: "That signed message is too old." };
  }
  const message = claimMessage(input.xUserId, wallet, issuedAt);
  const valid = await verifyMessage({ address: wallet, message, signature: input.signature });
  if (!valid) return { ok: false, reason: "Signature does not match that wallet." };
  let linked = 0;
  for (const claim of store.claims) {
    if (claim.xUserId === input.xUserId) {
      claim.wallet = wallet;
      linked += 1;
    }
  }
  if (linked === 0) return { ok: false, reason: "No pending launch for that X account." };
  return { ok: true, wallet };
}

export function pendingFor(store: XLaunchStore, xUserId: string): PendingClaim[] {
  return store.claims.filter((claim) => claim.xUserId === xUserId);
}
