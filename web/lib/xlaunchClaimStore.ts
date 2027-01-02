import { getAddress, type Address } from "viem";
import { kvCommand, kvConfig } from "./kv.ts";

/** One saved X-user-to-wallet link for an X post launch. */
export type XlaunchClaimLink = { xUserId: string; wallet: Address; issuedAt: number };

export interface XlaunchClaimStore {
  save(link: XlaunchClaimLink): Promise<void>;
  get(xUserId: string): Promise<XlaunchClaimLink | null>;
}

const keyFor = (xUserId: string) => `okpad:xlaunch:claim:${xUserId}`;

class MemoryXlaunchClaimStore implements XlaunchClaimStore {
  private readonly links = new Map<string, XlaunchClaimLink>();

  async save(link: XlaunchClaimLink): Promise<void> {
    this.links.set(link.xUserId, { ...link, wallet: getAddress(link.wallet) });
  }

  async get(xUserId: string): Promise<XlaunchClaimLink | null> {
    return this.links.get(xUserId) ?? null;
  }
}

class KvXlaunchClaimStore implements XlaunchClaimStore {
  constructor(private readonly kv: NonNullable<ReturnType<typeof kvConfig>>) {}

  async save(link: XlaunchClaimLink): Promise<void> {
    const wallet = getAddress(link.wallet);
    await kvCommand(this.kv, ["SET", keyFor(link.xUserId), JSON.stringify({ xUserId: link.xUserId, wallet, issuedAt: link.issuedAt })]);
  }

  async get(xUserId: string): Promise<XlaunchClaimLink | null> {
    const raw = await kvCommand(this.kv, ["GET", keyFor(xUserId)]);
    if (typeof raw !== "string" || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as { xUserId?: string; wallet?: string; issuedAt?: number };
      if (parsed.xUserId !== xUserId || typeof parsed.wallet !== "string" || typeof parsed.issuedAt !== "number") return null;
      return { xUserId, wallet: getAddress(parsed.wallet), issuedAt: parsed.issuedAt };
    } catch {
      return null;
    }
  }
}

const globalForClaims = globalThis as unknown as {
  __okpadXlaunchClaimStore?: XlaunchClaimStore;
  __okpadXlaunchClaimStoreForTests?: XlaunchClaimStore | null;
};

/** True when a shared KV store is connected. */
export function xlaunchClaimStoreIsShared(): boolean {
  return kvConfig() !== null;
}

/**
 * Store used by the claim API. Tests may inject one. Production without KV returns null
 * so a signature cannot be reported as a saved link.
 */
export function getXlaunchClaimStore(): XlaunchClaimStore | null {
  if (globalForClaims.__okpadXlaunchClaimStoreForTests !== undefined) {
    return globalForClaims.__okpadXlaunchClaimStoreForTests;
  }
  const kv = kvConfig();
  if (kv) {
    globalForClaims.__okpadXlaunchClaimStore ??= new KvXlaunchClaimStore(kv);
    return globalForClaims.__okpadXlaunchClaimStore;
  }
  if (process.env.NODE_ENV === "production") return null;
  globalForClaims.__okpadXlaunchClaimStore ??= new MemoryXlaunchClaimStore();
  return globalForClaims.__okpadXlaunchClaimStore;
}

export function setXlaunchClaimStoreForTests(store: XlaunchClaimStore | null | undefined): void {
  if (store === undefined) delete globalForClaims.__okpadXlaunchClaimStoreForTests;
  else globalForClaims.__okpadXlaunchClaimStoreForTests = store;
  delete globalForClaims.__okpadXlaunchClaimStore;
}

export function createMemoryXlaunchClaimStore(): XlaunchClaimStore {
  return new MemoryXlaunchClaimStore();
}
