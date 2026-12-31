import { holderDividendFactoryReady } from "./config.ts";
import type { LaunchForm } from "./launchForm.ts";

/**
 * Ready-made settings for the launch form, used by the examples on /build.
 *
 * A link such as /?tab=launch&setup=stablecoin names one of these setups. It carries no values of its
 * own, so a link can only pick from this list. It never sets the name, ticker, picture, links, first
 * buy or fee wallet, and it never sends anything.
 */
export type LaunchSettings = Pick<LaunchForm, "quoteId" | "preset" | "feeTarget" | "taxBps">;

export const SETUP_PARAM = "setup";

export const LAUNCH_SETUPS = {
  community: { quoteId: "OKB", preset: 0, feeTarget: "self", taxBps: 0 },
  holders: { quoteId: "OKB", preset: 0, feeTarget: "holders", taxBps: 0 },
  stablecoin: { quoteId: "USDC", preset: 0, feeTarget: "self", taxBps: 0 },
  "wrapped-stock": { quoteId: "wNVDAx", preset: 0, feeTarget: "self", taxBps: 0 },
  creator: { quoteId: "OKB", preset: 1, feeTarget: "other", taxBps: 0 },
  tax: { quoteId: "OKB", preset: 0, feeTarget: "self", taxBps: 100 },
} as const satisfies Record<string, LaunchSettings>;

export type LaunchSetupId = keyof typeof LAUNCH_SETUPS;

export const LAUNCH_SETUP_TITLES: Record<LaunchSetupId, string> = {
  community: "Community coin",
  holders: "Holder payouts",
  stablecoin: "Stablecoin pair",
  "wrapped-stock": "Wrapped stock pair",
  creator: "Creator coin",
  tax: "Small extra tax",
};

export function isLaunchSetupId(value: unknown): value is LaunchSetupId {
  return typeof value === "string" && Object.hasOwn(LAUNCH_SETUPS, value);
}

/** False when the site can't offer the setup right now, such as holder payouts without their contract. */
export function setupAvailable(id: LaunchSetupId): boolean {
  return LAUNCH_SETUPS[id].feeTarget !== "holders" || holderDividendFactoryReady();
}

/** The setup named in a page address, or null when there is none, it is unknown, or it is named twice. */
export function setupFromSearch(search: string): LaunchSetupId | null {
  const values = new URLSearchParams(search).getAll(SETUP_PARAM);
  const id = values.length === 1 ? values[0] : null;
  return isLaunchSetupId(id) && setupAvailable(id) ? id : null;
}

export function launchSetupHref(id: LaunchSetupId): string {
  return "/?tab=launch&" + SETUP_PARAM + "=" + id;
}

/** Page address without the setup, so a reload or a shared link doesn't change the form again. */
export function withoutSetup(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(SETUP_PARAM);
  return url.pathname + url.search + url.hash;
}

/** Puts a setup into a form and keeps everything the person typed themselves. */
export function applyLaunchSetup(form: LaunchForm, id: LaunchSetupId): LaunchForm {
  const settings: LaunchSettings = LAUNCH_SETUPS[id];
  return {
    ...form,
    ...settings,
    // An amount in one coin means something else in another.
    devBuy: settings.quoteId === form.quoteId ? form.devBuy : "",
    // A wallet typed for an earlier idea must not come back unnoticed as the one that gets the fees.
    feeRecipient: form.feeTarget === "other" && settings.feeTarget === "other" ? form.feeRecipient : "",
  };
}
