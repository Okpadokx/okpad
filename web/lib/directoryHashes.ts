import { fetchImageContentHash } from "./imageHash.ts";
import { parseMetadata } from "./metadata.ts";

/**
 * Total time the token directory may spend hashing artwork. The copycat warning in the
 * browser aborts the directory request after 10 s, so hashing stops well before that and
 * the directory still returns every name and ticker, with null for hashes not computed.
 */
export const DIRECTORY_HASH_BUDGET_MS = 6_000;
export const DIRECTORY_HASH_CONCURRENCY = 4;

type HashFn = (url: string, timeoutMs: number) => Promise<string | null>;

/**
 * Hashes the artwork of each metadata URI with bounded concurrency and a total time budget.
 * Each fetch gets at most the time left in the budget. Items not reached before the budget
 * ends get null.
 */
export async function hashDirectoryArtwork(
  metadataURIs: readonly string[],
  opts: { budgetMs?: number; concurrency?: number; hashFn?: HashFn; now?: () => number } = {},
): Promise<(string | null)[]> {
  const budgetMs = opts.budgetMs ?? DIRECTORY_HASH_BUDGET_MS;
  const concurrency = opts.concurrency ?? DIRECTORY_HASH_CONCURRENCY;
  const now = opts.now ?? Date.now;
  const hashFn: HashFn = opts.hashFn ?? ((url, timeoutMs) => fetchImageContentHash(url, { timeoutMs }));
  const deadline = now() + budgetMs;
  const hashes = new Array<string | null>(metadataURIs.length).fill(null);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, metadataURIs.length) }, async () => {
      while (cursor < metadataURIs.length) {
        const i = cursor++;
        const img = parseMetadata(metadataURIs[i]!).image;
        if (!img) continue;
        const remaining = deadline - now();
        if (remaining <= 0) continue;
        hashes[i] = await hashFn(img, Math.min(4_000, remaining)).catch(() => null);
      }
    }),
  );
  return hashes;
}
