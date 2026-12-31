import { revalidateTag, unstable_cache } from "next/cache.js";
import type { Address } from "viem";
import { isOfficialToken, noteOfficialToken, officialTokenKnown } from "./impersonation.ts";
import { clearOwnerHiddenCache, getModerationStore, readOwnerHiddenTokens } from "./moderation.ts";
import { parseEnvControl } from "./siteControl.ts";

/**
 * Every read of the hidden list from Vercel Blob is a "list", and the Hobby plan includes 2,000 of
 * those a month before Blob stops working for 30 days. All server instances therefore share one copy
 * in the Next.js data cache. Hiding or showing a token clears it at once.
 */
const TAG = "owner-hidden-tokens";
const SHARED_SECONDS = 60 * 60;

const readShared = unstable_cache(
  async (_storeKind: string) => {
    const store = getModerationStore();
    if (!store) throw new Error("Moderation storage is not set up");
    return store.listHidden();
  },
  ["owner-hidden-tokens-v1"],
  { tags: [TAG], revalidate: SHARED_SECONDS },
);

/**
 * Second copy that a change does not clear. It is only used when storage cannot be read right after a change
 * or on a new server, so a storage outage does not bring hidden tokens back. At most one change behind.
 */
let lastRead: string[] | null = null;
const lastGood = unstable_cache(
  async () => {
    if (!lastRead) throw new Error("Nothing was read yet");
    return lastRead;
  },
  ["owner-hidden-tokens-last-good"],
  { revalidate: 5 * 60 },
);

async function readWithFallback(kind: string): Promise<Address[]> {
  try {
    const list = await readShared(kind);
    lastRead = list;
    void lastGood().catch(() => undefined);
    return list;
  } catch (error) {
    try {
      return (await lastGood()) as Address[];
    } catch {
      throw error;
    }
  }
}

/** Hidden by the owner in storage, or listed in OKPAD_SITE_CONTROL. The official OKPad token is never hidden. */
export async function readHiddenTokensShared(): Promise<Set<string>> {
  // The kind is part of the cache key, so switching storage does not keep the old list.
  const kind = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL ? "kv" : "blob";
  const stored = await readOwnerHiddenTokens(() => readWithFallback(kind));
  const env = parseEnvControl(process.env.OKPAD_SITE_CONTROL)?.hide ?? [];
  return new Set([...stored, ...env].filter((address) => !isOfficialToken(address)));
}

/** Call after the stored list changed. */
export function hiddenTokensChanged(): void {
  revalidateTag(TAG);
  clearOwnerHiddenCache();
}

let officialRead = "";
const sharedOfficial = unstable_cache(
  async () => {
    if (!officialRead) throw new Error("No official token was read yet");
    return officialRead;
  },
  ["official-token-last-good"],
  { revalidate: 5 * 60 },
);

/**
 * Called with the fee router's mainToken after every list read. When that one read fails on a new server, the
 * token other servers read before is used, so the official token is not taken for a fake of itself.
 */
export async function rememberOfficialToken(mainToken: string | null | undefined): Promise<void> {
  noteOfficialToken(mainToken);
  if (mainToken && isOfficialToken(mainToken)) {
    officialRead = mainToken;
    void sharedOfficial().catch(() => undefined);
  } else if (!officialTokenKnown()) {
    noteOfficialToken(await sharedOfficial().catch(() => ""));
  }
}
