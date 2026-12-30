import { revalidateTag, unstable_cache } from "next/cache.js";
import { clearOwnerHiddenCache, getModerationStore, readOwnerHiddenTokens } from "./moderation.ts";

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

export function readHiddenTokensShared(): Promise<Set<string>> {
  // The kind is part of the cache key, so switching storage does not keep the old list.
  const kind = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL ? "kv" : "blob";
  return readOwnerHiddenTokens(() => readShared(kind));
}

/** Call after the stored list changed. */
export function hiddenTokensChanged(): void {
  revalidateTag(TAG);
  clearOwnerHiddenCache();
}
