import { createHash } from "node:crypto";

/**
 * Stable 16-character key for an IP address, used for report limits. Salted with a server secret so
 * the stored key cannot be turned back into an address by hashing every IP.
 */
export function reporterKeyFor(ip: string, env: Record<string, string | undefined> = process.env): string {
  const salt =
    env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.BLOB_READ_WRITE_TOKEN || "okpad-reports";
  return createHash("sha256").update(salt).update("\n").update(ip).digest("hex").slice(0, 16);
}
