import { getAddress, isAddress, type Address } from "viem";
import { APP_DOMAIN, ZERO_ADDRESS } from "./config";

/**
 * Custom referral codes.
 *
 * A wallet's default referral code is its own address, so `?ref=0x...` links keep working.
 * A wallet can also pick a short custom code (3-24 letters, numbers, `-` or `_`).
 *
 * Custom codes are saved in this browser and registered in the shared code directory
 * (`/api/referrals/codes`) so other people's browsers can turn `?ref=<code>` back into
 * the wallet address. Each browser also keeps a small local directory of codes it has
 * saved or looked up, so lookups keep working if the shared directory is unavailable.
 */

export const REFERRAL_CODE_MIN_LENGTH = 3;
export const REFERRAL_CODE_MAX_LENGTH = 24;
export const CUSTOM_CODE_STORAGE_KEY = "okpad_referral_custom_codes";
export const CODE_DIRECTORY_STORAGE_KEY = "okpad_referral_code_directory";
export const REFERRAL_CODES_API = "/api/referrals/codes";

const CODE_PATTERN = /^[a-z0-9_-]+$/;

export const RESERVED_REFERRAL_CODES: ReadonlySet<string> = new Set([
  "okpad",
  "okpadfamily",
  "admin",
  "administrator",
  "official",
  "support",
  "team",
  "staff",
  "mod",
  "moderator",
  "ref",
  "referral",
  "referrals",
  "null",
  "undefined",
  "none",
  "test",
]);

export type CodeValidation = { ok: true; code: string } | { ok: false; error: string };

export function normalizeReferralCode(raw: string | null | undefined): string {
  return (raw || "").trim().replace(/^@+/, "").toLowerCase();
}

export function validateCustomReferralCode(raw: string | null | undefined): CodeValidation {
  const code = normalizeReferralCode(raw);
  if (!code) return { ok: false, error: "Enter a code." };
  if (/^0x/i.test(code) || isAddress(code)) {
    return { ok: false, error: "Codes can't look like a wallet address. Try letters or numbers instead." };
  }
  if (code.length < REFERRAL_CODE_MIN_LENGTH || code.length > REFERRAL_CODE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Codes must be ${REFERRAL_CODE_MIN_LENGTH}-${REFERRAL_CODE_MAX_LENGTH} characters long.`,
    };
  }
  if (!CODE_PATTERN.test(code)) {
    return { ok: false, error: "Use only letters, numbers, hyphens (-) and underscores (_)." };
  }
  if (RESERVED_REFERRAL_CODES.has(code)) {
    return { ok: false, error: `"${code}" is reserved. Please pick another code.` };
  }
  return { ok: true, code };
}

/**
 * Pulls the referral value out of whatever the user typed or pasted:
 * a bare code, a wallet address, `?ref=...`, or a full link such as
 * `https://okpad.family/?ref=abc` or `okpad.family/referrals?ref=abc`.
 */
export function extractReferralInput(raw: string | null | undefined): string {
  let value = (raw || "").trim();
  if (!value) return "";
  const refMatch = value.match(/[?&#]ref=([^&#\s]*)/i);
  if (refMatch) {
    try {
      value = decodeURIComponent(refMatch[1]);
    } catch {
      value = refMatch[1];
    }
  } else if (/^https?:\/\//i.test(value) || /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(value)) {
    // A link without ?ref= has no code in it.
    return "";
  }
  return value.trim();
}

function normalizeAddress(raw: unknown): Address | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !isAddress(trimmed)) return null;
  const checksummed = getAddress(trimmed);
  if (checksummed.toLowerCase() === ZERO_ADDRESS) return null;
  return checksummed;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable (private mode); the in-page state still updates.
  }
}

/** Custom code chosen by a wallet, saved in this browser. */
export function readCustomReferralCode(account: string | null | undefined): string | null {
  const owner = normalizeAddress(account);
  if (!owner) return null;
  const map = readJson<Record<string, unknown>>(CUSTOM_CODE_STORAGE_KEY, {});
  const code = map[owner.toLowerCase()];
  if (typeof code !== "string") return null;
  const checked = validateCustomReferralCode(code);
  return checked.ok ? checked.code : null;
}

export function saveCustomReferralCode(account: string, code: string | null): void {
  const owner = normalizeAddress(account);
  if (!owner) return;
  const map = readJson<Record<string, string>>(CUSTOM_CODE_STORAGE_KEY, {});
  if (code) {
    const checked = validateCustomReferralCode(code);
    if (!checked.ok) return;
    map[owner.toLowerCase()] = checked.code;
    rememberReferralCode(checked.code, owner);
  } else {
    delete map[owner.toLowerCase()];
  }
  writeJson(CUSTOM_CODE_STORAGE_KEY, map);
}

/** Local directory: code -> wallet address. */
export function lookupLocalReferralCode(code: string): Address | null {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return null;
  const dir = readJson<Record<string, unknown>>(CODE_DIRECTORY_STORAGE_KEY, {});
  return normalizeAddress(dir[normalized]);
}

export function rememberReferralCode(code: string, address: string): void {
  const normalized = normalizeReferralCode(code);
  const owner = normalizeAddress(address);
  if (!normalized || !owner) return;
  const dir = readJson<Record<string, string>>(CODE_DIRECTORY_STORAGE_KEY, {});
  dir[normalized] = owner;
  writeJson(CODE_DIRECTORY_STORAGE_KEY, dir);
}

export function forgetLocalReferralCode(code: string, owner?: string | null): void {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return;
  const dir = readJson<Record<string, string>>(CODE_DIRECTORY_STORAGE_KEY, {});
  const current = normalizeAddress(dir[normalized]);
  if (!current) return;
  if (owner && current.toLowerCase() !== owner.toLowerCase()) return;
  delete dir[normalized];
  writeJson(CODE_DIRECTORY_STORAGE_KEY, dir);
}

/** Looks up a custom code: shared directory first, then this browser's local directory. */
export async function lookupReferralCode(code: string): Promise<Address | null> {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return null;
  try {
    const res = await fetch(`${REFERRAL_CODES_API}?code=${encodeURIComponent(normalized)}`, { cache: "no-store" });
    if (res.ok) {
      const body = (await res.json()) as { address?: unknown };
      const address = normalizeAddress(body.address);
      if (address) {
        rememberReferralCode(normalized, address);
        return address;
      }
    } else if (res.status === 404) {
      // Not in the shared directory. Fall back to a code saved in this browser.
      return lookupLocalReferralCode(normalized);
    }
  } catch {
    // Offline or directory unavailable: use the local directory.
  }
  return lookupLocalReferralCode(normalized);
}

/** Reads the custom code the shared directory has on file for a wallet. */
export async function fetchCustomCodeForAddress(account: string): Promise<string | null> {
  const owner = normalizeAddress(account);
  if (!owner) return null;
  try {
    const res = await fetch(`${REFERRAL_CODES_API}?address=${encodeURIComponent(owner)}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { code?: unknown };
    if (typeof body.code !== "string") return null;
    const checked = validateCustomReferralCode(body.code);
    return checked.ok ? checked.code : null;
  } catch {
    return null;
  }
}

export function buildReferralCodeSignMessage(params: {
  address: string;
  code: string | null;
  issuedAt: number;
}): string {
  return [
    "OKPad referral code",
    `Domain: ${APP_DOMAIN}`,
    `Wallet: ${getAddress(params.address)}`,
    `Code: ${params.code ? normalizeReferralCode(params.code) : "(default)"}`,
    `Issued at: ${params.issuedAt}`,
  ].join("\n");
}

export type RegisterResult =
  | { ok: true; code: string | null }
  | { ok: false; status: number; error: string };

/** Registers (or, with code = null, resets) a wallet's custom code in the shared directory. */
export async function registerReferralCode(params: {
  address: string;
  code: string | null;
  signature: string;
  issuedAt: number;
}): Promise<RegisterResult> {
  try {
    const res = await fetch(REFERRAL_CODES_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { code?: unknown; error?: unknown };
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof body.error === "string" ? body.error : "The code couldn't be saved. Try again in a moment.",
      };
    }
    return { ok: true, code: typeof body.code === "string" ? body.code : null };
  } catch {
    return { ok: false, status: 0, error: "The code couldn't be saved, because OKPad couldn't be reached. Try again in a moment." };
  }
}
