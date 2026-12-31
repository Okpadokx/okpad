/** Tells a tab that was opened before a contract change that it is out of date. */
import { keccak256, toHex } from "viem";
import { CHAINS } from "./chains.ts";
import { CURRENT_SUITE } from "./suites.ts";

export const SITE_VERSION_PATH = "/site-version";
const FRESH_MS = 30_000;

/** Changes whenever the contracts new launches and trades use change. */
export const SITE_CONTRACTS_ID = keccak256(
  toHex(
    [CURRENT_SUITE.factory, CURRENT_SUITE.feeRouter, CURRENT_SUITE.lpLocker, CURRENT_SUITE.taxRouter, CURRENT_SUITE.dividendFactory, CHAINS.mainnet.swapRouter02]
      .join(",")
      .toLowerCase(),
  ),
).slice(0, 18);

export type SiteVersionState = "current" | "old" | "unknown";

let last: { at: number; state: SiteVersionState } | null = null;

/** Compares the contracts built into this tab with the ones the site serves now. */
export async function siteVersionState(fetchFn: typeof fetch = fetch, inBrowser = typeof window !== "undefined"): Promise<SiteVersionState> {
  if (!inBrowser) return "current";
  if (last && last.state !== "unknown" && Date.now() - last.at < FRESH_MS) return last.state;
  let state: SiteVersionState = "unknown";
  try {
    const res = await fetchFn(SITE_VERSION_PATH, { cache: "no-store", signal: AbortSignal.timeout(6_000) });
    if (res.ok) {
      const body = (await res.json()) as { contracts?: unknown };
      if (typeof body.contracts === "string") state = body.contracts === SITE_CONTRACTS_ID ? "current" : "old";
    }
  } catch {
    /* unknown */
  }
  last = { at: Date.now(), state };
  return state;
}
