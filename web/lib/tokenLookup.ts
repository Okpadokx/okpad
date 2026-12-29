/**
 * Decides whether an address that isn't in the cached token list should be a 404. The list can be
 * up to a minute old, so a token launched seconds ago is missing from it. The launchpad itself is
 * asked before saying a token doesn't exist, and any doubt (slow or failing network) means "don't
 * know", which keeps the normal page instead of a wrong 404.
 */

export type LaunchCheck = "launched" | "unknown" | "unsure";

const ADDRESS = /^0x[0-9a-f]{40}$/i;

/** Lowercased address from a URL part, or null when it isn't one. */
export function addressFromPath(raw: unknown): `0x${string}` | null {
  if (typeof raw !== "string") return null;
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return null;
  }
  text = text.trim();
  return ADDRESS.test(text) ? (text.toLowerCase() as `0x${string}`) : null;
}

const UNKNOWN_TTL_MS = 5_000;
const MAX_REMEMBERED = 2_000;

/** Wraps an on-chain "was this launched here?" read with a time limit and a small memory. */
export function createLaunchCheck(
  read: (address: `0x${string}`) => Promise<boolean>,
  { timeoutMs = 3_000, now = Date.now }: { timeoutMs?: number; now?: () => number } = {},
): (address: `0x${string}`) => Promise<LaunchCheck> {
  const remembered = new Map<string, { launched: boolean; until: number }>();
  return async (address) => {
    const hit = remembered.get(address);
    if (hit && hit.until > now()) return hit.launched ? "launched" : "unknown";
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const launched = await Promise.race([
        read(address),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timed out")), timeoutMs);
        }),
      ]);
      if (remembered.size >= MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
      // A launch is permanent. "Not launched" can change any second, so it is only kept briefly.
      remembered.set(address, { launched, until: launched ? Infinity : now() + UNKNOWN_TTL_MS });
      return launched ? "launched" : "unknown";
    } catch {
      return "unsure";
    } finally {
      clearTimeout(timer);
    }
  };
}
