import { APP_DOMAIN } from "./config";
import { sanitizeText, sanitizeUrl } from "./metadata";

export type LocalProfile = {
  displayName: string;
  bio: string;
  xHandle: string;
  telegram: string;
  signature?: string;
  signedMessage?: string;
};

const KEY_PREFIX = "okpad.profile.";

export function profileStorageKey(address: string) {
  return `${KEY_PREFIX}${address.toLowerCase()}`;
}

export function emptyProfile(): LocalProfile {
  return { displayName: "", bio: "", xHandle: "", telegram: "" };
}

export function sanitizeHandle(raw: string, max = 32): string {
  const cleaned = sanitizeText(raw.replace(/^@/, ""), max);
  if (!cleaned) return "";
  if (!/^[A-Za-z0-9_]+$/.test(cleaned)) throw new Error("Handle can use letters, numbers, and underscores only.");
  return cleaned;
}

export function sanitizeSocial(raw: string, host: "x" | "telegram"): string {
  const value = raw.trim();
  if (!value) return "";
  if (value.startsWith("https://") || value.startsWith("ipfs://")) {
    const url = sanitizeUrl(value);
    const allowed =
      host === "x"
        ? url.startsWith("https://x.com/") || url.startsWith("https://twitter.com/")
        : url.startsWith("https://t.me/");
    if (!allowed) throw new Error(host === "x" ? "X links must use https://x.com/." : "Telegram links must use https://t.me/.");
    return url;
  }
  return sanitizeHandle(value, host === "x" ? 15 : 32);
}

export function sanitizeProfile(input: LocalProfile): LocalProfile {
  return {
    displayName: sanitizeText(input.displayName, 32),
    bio: sanitizeText(input.bio, 160),
    xHandle: sanitizeSocial(input.xHandle, "x"),
    telegram: sanitizeSocial(input.telegram, "telegram"),
    signature: input.signature,
    signedMessage: input.signedMessage,
  };
}

export function readLocalProfile(address: string): LocalProfile {
  if (typeof window === "undefined") return emptyProfile();
  try {
    const raw = window.localStorage.getItem(profileStorageKey(address));
    if (!raw) return emptyProfile();
    const parsed = JSON.parse(raw) as Partial<LocalProfile>;
    return sanitizeProfile({
      displayName: parsed.displayName || "",
      bio: parsed.bio || "",
      xHandle: parsed.xHandle || "",
      telegram: parsed.telegram || "",
      signature: parsed.signature,
      signedMessage: parsed.signedMessage,
    });
  } catch {
    return emptyProfile();
  }
}

export function writeLocalProfile(address: string, profile: LocalProfile) {
  const clean = sanitizeProfile(profile);
  window.localStorage.setItem(profileStorageKey(address), JSON.stringify(clean));
  return clean;
}

/** Names the site and the time, so the signature is worth nothing anywhere else. */
export function ownershipMessage(address: string, issuedAt = Date.now()) {
  return ["OKPad profile ownership", `Domain: ${APP_DOMAIN}`, `Wallet: ${address.toLowerCase()}`, `Issued at: ${issuedAt}`].join("\n");
}

/** True for a message made by ownershipMessage for this wallet. Any other signed text proves nothing here. */
export function isOwnershipMessage(message: string | undefined, address: string): boolean {
  const issuedAt = /\nIssued at: (\d{13})$/.exec(message ?? "")?.[1];
  return issuedAt !== undefined && message === ownershipMessage(address, Number(issuedAt));
}
