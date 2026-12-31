import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Address, Hex } from "viem";

/**
 * Launches must not incur costs or custody fees before claims can be stored and paid.
 * Set this only after the durable claim and payout integration is implemented.
 */
export const CLAIM_STORAGE_READY = false;
export function canEnableXLaunch(requested: boolean): boolean {
  return requested && CLAIM_STORAGE_READY;
}
export const XLAUNCH_ENABLED = canEnableXLaunch(process.env.XLAUNCH_ENABLED === "on");

export const X_HANDLE = "okpadfamily";
export const SITE_URL = "https://okpad.family";
export const FACTORY = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe" as Address;
export const TOKEN_DEPLOYER = "0x04dC30216042379926887F1B29beFF071c891233" as Address;
export const FEE_ROUTER = "0x8F8C14014d215aD892454F93cfbb925073b1B8cF" as Address;
export const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;

const here = dirname(fileURLToPath(import.meta.url));
function readManifest(): { launchpadTokenCreationCode: Hex } {
  const candidates = [
    resolve(here, "../../deployments/xlayer-196-v1-6.json"),
    resolve(here, "../../../deployments/xlayer-196-v1-6.json"),
  ];
  for (const path of candidates) {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as { launchpadTokenCreationCode: Hex };
    } catch {
      /* try the next layout: dist/ or .test-dist/src/ */
    }
  }
  throw new Error("Could not read deployments/xlayer-196-v1-6.json");
}
const manifest = readManifest();

export const LAUNCHPAD_TOKEN_CREATION_CODE = manifest.launchpadTokenCreationCode;

export const RATE_LIMIT_PER_HOUR = 1;
export const RATE_LIMIT_PER_DAY = 3;
/** Launch fee is 0.01 OKB. Cap covers fee plus a gas buffer. */
export const DAILY_SPEND_CAP_WEI = 500_000_000_000_000_000n; // 0.5 OKB
export const LAUNCH_COST_WEI = 20_000_000_000_000_000n; // 0.02 OKB reserved per launch
