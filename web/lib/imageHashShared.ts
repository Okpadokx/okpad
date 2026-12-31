import { unstable_cache } from "next/cache.js";
import { fetchImageContentHash, rememberImageHash } from "./imageHash.ts";

const load = unstable_cache(
  async (url: string) => {
    const hash = await fetchImageContentHash(url);
    // Errors are not cached, so an image host that was down is asked again later.
    if (!hash) throw new Error("No hash");
    return hash;
  },
  ["token-image-hash-v2"],
  { revalidate: 7 * 24 * 60 * 60 },
);

/** Hash of a launched token's image, downloaded once a week for all server instances together. */
export async function sharedImageContentHash(url: string): Promise<string | null> {
  try {
    const hash = await load(url);
    rememberImageHash(url, hash);
    return hash;
  } catch {
    return null;
  }
}
