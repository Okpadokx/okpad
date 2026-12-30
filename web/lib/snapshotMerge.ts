import type { LaunchSnapshot } from "./snapshotCodec";

/**
 * Checks a fresh snapshot against the last good one. Launches are permanent, so a token that was listed
 * before and is missing now means part of the chain read failed. Such tokens keep their last known row.
 * Throws when the read failed completely, because an empty list would otherwise look like "no tokens".
 */
export function completeSnapshot(next: LaunchSnapshot, previous: LaunchSnapshot | null): LaunchSnapshot {
  if (!next.deployed) return next;
  if (next.tokens.length === 0 && (next.blockNumber === null || (previous?.tokens.length ?? 0) > 0)) {
    throw new Error("The token list could not be read");
  }
  if (!previous) return next;
  const listed = new Set(next.tokens.map((t) => t.address.toLowerCase()));
  const missing = previous.tokens.filter((t) => !listed.has(t.address.toLowerCase()));
  if (missing.length === 0) return next;
  const tokens = [...next.tokens, ...missing].sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
  return { ...next, tokens };
}
