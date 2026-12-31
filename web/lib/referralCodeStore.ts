import { getAddress, type Address } from "viem";

/**
 * Shared directory of custom referral codes (code -> wallet, wallet -> code).
 * Uses Upstash / Vercel KV REST when KV_REST_API_URL + KV_REST_API_TOKEN
 * (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) are configured,
 * otherwise an in-memory map for local development.
 */

export type ReferralCodeRecord = { code: string; address: Address };

export interface ReferralCodeStore {
  getByCode(code: string): Promise<Address | null>;
  getByAddress(address: Address): Promise<string | null>;
  /** Claims `code` for `address`. Returns the current owner when the code belongs to someone else. */
  claim(code: string, address: Address): Promise<{ ok: true } | { ok: false; owner: Address }>;
  /** Removes the wallet's current custom code. */
  release(address: Address): Promise<void>;
}

const codeKey = (code: string) => `okpad:refcode:code:${code}`;
const ownerKey = (address: string) => `okpad:refcode:owner:${address.toLowerCase()}`;

class MemoryReferralCodeStore implements ReferralCodeStore {
  private readonly byCode = new Map<string, Address>();
  private readonly byOwner = new Map<string, string>();

  async getByCode(code: string): Promise<Address | null> {
    return this.byCode.get(code) ?? null;
  }

  async getByAddress(address: Address): Promise<string | null> {
    return this.byOwner.get(address.toLowerCase()) ?? null;
  }

  async claim(code: string, address: Address): Promise<{ ok: true } | { ok: false; owner: Address }> {
    const owner = this.byCode.get(code);
    if (owner && owner.toLowerCase() !== address.toLowerCase()) return { ok: false, owner };
    const previous = this.byOwner.get(address.toLowerCase());
    if (previous && previous !== code) this.byCode.delete(previous);
    this.byCode.set(code, getAddress(address));
    this.byOwner.set(address.toLowerCase(), code);
    return { ok: true };
  }

  async release(address: Address): Promise<void> {
    const previous = this.byOwner.get(address.toLowerCase());
    if (previous && this.byCode.get(previous)?.toLowerCase() === address.toLowerCase()) {
      this.byCode.delete(previous);
    }
    this.byOwner.delete(address.toLowerCase());
  }
}

class UpstashReferralCodeStore implements ReferralCodeStore {
  constructor(
    private readonly restUrl: string,
    private readonly restToken: string,
  ) {}

  private async command(args: (string | number)[]): Promise<unknown> {
    const res = await fetch(this.restUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.restToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      cache: "no-store",
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) throw new Error(`Referral code store request failed (${res.status})`);
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) throw new Error(`Referral code store error: ${payload.error}`);
    return payload.result;
  }

  private async pipeline(commands: (string | number)[][]): Promise<unknown[]> {
    const res = await fetch(`${this.restUrl.replace(/\/+$/, "")}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.restToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(commands),
      cache: "no-store",
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) throw new Error(`Referral code store request failed (${res.status})`);
    const payload = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    for (const item of payload) {
      if (item.error) throw new Error(`Referral code store error: ${item.error}`);
    }
    return payload.map((item) => item.result);
  }

  async getByCode(code: string): Promise<Address | null> {
    const raw = await this.command(["GET", codeKey(code)]);
    return typeof raw === "string" && raw ? getAddress(raw) : null;
  }

  async getByAddress(address: Address): Promise<string | null> {
    const raw = await this.command(["GET", ownerKey(address)]);
    return typeof raw === "string" && raw ? raw : null;
  }

  async claim(code: string, address: Address): Promise<{ ok: true } | { ok: false; owner: Address }> {
    const owner = getAddress(address);
    const claimed = await this.command(["SET", codeKey(code), owner, "NX"]);
    if (claimed !== "OK") {
      const current = await this.getByCode(code);
      if (current && current.toLowerCase() !== owner.toLowerCase()) return { ok: false, owner: current };
    }
    const previous = await this.getByAddress(owner);
    const commands: (string | number)[][] = [["SET", ownerKey(owner), code]];
    if (previous && previous !== code) commands.push(["DEL", codeKey(previous)]);
    await this.pipeline(commands);
    return { ok: true };
  }

  async release(address: Address): Promise<void> {
    const owner = getAddress(address);
    const previous = await this.getByAddress(owner);
    const commands: (string | number)[][] = [["DEL", ownerKey(owner)]];
    if (previous) {
      const current = await this.getByCode(previous);
      if (!current || current.toLowerCase() === owner.toLowerCase()) commands.push(["DEL", codeKey(previous)]);
    }
    await this.pipeline(commands);
  }
}

const globalForReferralCodes = globalThis as unknown as { __okpadReferralCodeStore?: ReferralCodeStore };

export function getReferralCodeStore(): ReferralCodeStore {
  if (!globalForReferralCodes.__okpadReferralCodeStore) {
    const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
    const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
    globalForReferralCodes.__okpadReferralCodeStore =
      kvUrl && kvToken ? new UpstashReferralCodeStore(kvUrl, kvToken) : new MemoryReferralCodeStore();
  }
  return globalForReferralCodes.__okpadReferralCodeStore;
}

export function referralCodeStoreIsShared(): boolean {
  return Boolean(
    (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) &&
      (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN),
  );
}
