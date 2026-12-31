/**
 * Small Upstash / Vercel KV REST client used for shared rate limits.
 * Every call has a deadline and no automatic retry, so callers can fall back instead of waiting.
 */
export type KvConfig = { url: string; token: string };
export type KvArg = string | number;

export const KV_TIMEOUT_MS = 1_500;

/** KV settings from the environment, or null when no KV store is connected. */
export function kvConfig(env: Record<string, string | undefined> = process.env): KvConfig | null {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

export async function kvCommand(kv: KvConfig, args: KvArg[], timeoutMs = KV_TIMEOUT_MS): Promise<unknown> {
  const res = await fetch(kv.url, {
    method: "POST",
    headers: { Authorization: "Bearer " + kv.token, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error("Storage request failed");
  const reply = (await res.json()) as { result?: unknown; error?: string };
  if (reply.error) throw new Error("Storage error");
  return reply.result;
}
