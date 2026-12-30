import { stripHiddenChars } from "./tokenText.ts";

/**
 * Emergency switch for this website: a notice for every visitor, and a pause for the launch and buy buttons.
 * It only changes what this website offers. The contracts on X Layer keep running, and selling and claiming
 * always stay available. This file is shared by the server and the browser; storage is in siteControlStore.ts.
 */
export type SiteControl = {
  notice: string;
  pauseLaunch: boolean;
  pauseBuy: boolean;
  /** When the owner signed this state, in milliseconds. 0 when it was never set. */
  updatedAt: number;
};

/** Answer of /api/site-status. `known` is false when storage could not be read, so browsers keep what they had. */
export type SiteStatus = SiteControl & { known: boolean };

export const MAX_NOTICE_LENGTH = 280;
export const NO_CONTROL: SiteControl = { notice: "", pauseLaunch: false, pauseBuy: false, updatedAt: 0 };

export const PAUSE_SCOPE_TEXT =
  "This only affects this website. The OKPad contracts on X Layer keep running, and you can still sell and claim here.";

export function cleanNotice(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return Array.from(stripHiddenChars(raw.slice(0, 4_000)).replace(/\s+/gu, " ").trim()).slice(0, MAX_NOTICE_LENGTH).join("");
}

/** Reads a stored or received state. Null when it is not one. */
export function parseSiteControl(raw: unknown): SiteControl | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.pauseLaunch !== "boolean" || typeof row.pauseBuy !== "boolean") return null;
  const updatedAt = Number.isSafeInteger(row.updatedAt) && (row.updatedAt as number) >= 0 ? (row.updatedAt as number) : 0;
  return { notice: cleanNotice(row.notice), pauseLaunch: row.pauseLaunch, pauseBuy: row.pauseBuy, updatedAt };
}

/** The exact settings line the owner signs. */
export function siteControlDetail(control: Pick<SiteControl, "notice" | "pauseLaunch" | "pauseBuy">): string {
  return JSON.stringify({ notice: cleanNotice(control.notice), pauseLaunch: control.pauseLaunch, pauseBuy: control.pauseBuy });
}

export type EnvControl = SiteControl & { hide: string[] };

/**
 * OKPAD_SITE_CONTROL, for when no storage is connected. Either JSON such as
 * {"notice":"...","pauseLaunch":true,"pauseBuy":true,"hide":["0x..."]}, or just the word "pause".
 * Someone sets this in a hurry, so a typing mistake must not turn a pause into nothing.
 */
export function parseEnvControl(raw: string | undefined): EnvControl | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const hide = [...new Set((text.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g) ?? []).map((a) => a.toLowerCase()))];
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const row = parsed as Record<string, unknown>;
      const on = (value: unknown) => value === true || value === 1 || /^(?:true|1|yes|on)$/i.test(String(value));
      return {
        notice: cleanNotice(row.notice),
        pauseLaunch: on(row.pauseLaunch) || on(row.pause),
        pauseBuy: on(row.pauseBuy) || on(row.pause),
        updatedAt: 0,
        hide,
      };
    }
  } catch {
    // Not JSON: plain words, handled below.
  }
  const pause = /(?<!un[\s-]?)pause/i.test(text);
  const looksLikeCode = /[{}[\]"]/.test(text) || hide.length > 0;
  return { notice: pause || looksLikeCode ? "" : cleanNotice(text), pauseLaunch: pause, pauseBuy: pause, updatedAt: 0, hide };
}

/** A pause set in either place counts. The stored notice is newer than the one in the settings. */
export function mergeControls(stored: SiteControl | null, env: SiteControl | null): SiteControl {
  return {
    notice: stored?.notice || env?.notice || "",
    pauseLaunch: Boolean(stored?.pauseLaunch || env?.pauseLaunch),
    pauseBuy: Boolean(stored?.pauseBuy || env?.pauseBuy),
    updatedAt: stored?.updatedAt ?? 0,
  };
}

/** What a browser shows after an answer. An unknown answer can add a pause, but never lifts one. */
export function nextSiteStatus(previous: SiteControl | null, answer: SiteStatus | null): SiteControl {
  const before = previous ?? NO_CONTROL;
  if (!answer) return before;
  const { known, ...control } = answer;
  return known ? control : mergeControls(before, control);
}

/**
 * Why the owner's switch stops an action on this website, or null when it may go ahead. Selling and claiming are
 * never stopped. `withFirstBuy` is a launch that also buys tokens.
 */
export function pauseReason(
  control: Pick<SiteControl, "pauseLaunch" | "pauseBuy">,
  action: "launch" | "buy" | "sell" | "claim",
  withFirstBuy = false,
): string | null {
  if (action === "launch" && control.pauseLaunch) return "Launching is paused on this website right now.";
  if (action === "launch" && withFirstBuy && control.pauseBuy) return "Buying is paused on this website right now. Set the first buy to 0 to launch.";
  if (action === "buy" && control.pauseBuy) return "Buying is paused on this website right now. You can still sell.";
  return null;
}
