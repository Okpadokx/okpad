import { getAddress } from "viem";
import { APP_DOMAIN } from "./config.ts";

/** Signed on okpad.family so an X launch can name the wallet that should receive creator fees. */
export function xlaunchClaimMessage(xUserId: string, wallet: string, issuedAt: number): string {
  return [
    "OKPad X launch claim",
    `Domain: ${APP_DOMAIN}`,
    `X user: ${xUserId}`,
    `Wallet: ${getAddress(wallet)}`,
    `Issued at: ${issuedAt}`,
  ].join("\n");
}
