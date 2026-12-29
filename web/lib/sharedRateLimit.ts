import { kvCommand, kvConfig, type KvConfig } from "./kv.ts";
import { SlidingWindowIpRateLimiter } from "./rpcGuard.ts";

// Counting and setting the expiry happen in one step, so a counter can never be left without one.
const COUNT_SCRIPT =
  "local n=redis.call('INCR',KEYS[1]) if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end return n";

/**
 * Rate limit shared by every server instance when KV is connected. The local limiter always runs
 * first, so a KV outage falls back to per-instance limits instead of no limit at all.
 */
export class SharedRateLimiter {
  private readonly local: SlidingWindowIpRateLimiter;
  private readonly name: string;
  private readonly max: number;
  private readonly windowMs: number;
  private readonly kv: () => KvConfig | null;

  constructor(name: string, max: number, windowMs: number, maxKeys = 2_000, kv: () => KvConfig | null = () => kvConfig()) {
    this.name = name;
    this.max = max;
    this.windowMs = windowMs;
    this.kv = kv;
    this.local = new SlidingWindowIpRateLimiter(max, windowMs, maxKeys);
  }

  async allow(key: string): Promise<boolean> {
    if (!this.local.allow(key).allowed) return false;
    const kv = this.kv();
    if (!kv) return true;
    try {
      const count = await kvCommand(kv, ["EVAL", COUNT_SCRIPT, 1, "okpad:rate:" + this.name + ":" + key, this.windowMs]);
      return Number(count) <= this.max;
    } catch {
      return true;
    }
  }
}
