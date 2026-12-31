import type { ChainKey } from "./chains";

/** A broadcast trade stays pending until its receipt is resolved. */
export type PendingTrade = {
  hash: `0x${string}`;
  account: string;
  token: string;
  chainKey: ChainKey;
  side: "buy" | "sell";
  paid: string;
  native: boolean;
  sentAt: number;
};

const LEGACY_KEY = "okpad.trade.pending.v1";
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function key(account: string, chainKey: ChainKey): string {
  return `${LEGACY_KEY}.${chainKey}.${account.toLowerCase()}`;
}

function validTrade(value: unknown, legacy = false): PendingTrade | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<PendingTrade>;
  if (typeof row.hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(row.hash)) return null;
  if (typeof row.account !== "string" || typeof row.token !== "string" || typeof row.sentAt !== "number" ||
      !Number.isFinite(row.sentAt) || typeof row.paid !== "string" || typeof row.native !== "boolean") return null;
  if (row.side !== "buy" && row.side !== "sell") return null;
  // The old record did not include a chain. Its original deployment was mainnet.
  const chainKey = row.chainKey ?? (legacy ? "mainnet" : null);
  if (chainKey !== "mainnet" && chainKey !== "testnet") return null;
  return { ...row, chainKey } as PendingTrade;
}

function parseStored(storage: StorageLike | null, key: string): unknown {
  try {
    return JSON.parse(storage?.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function readRows(account: string, chainKey: ChainKey, storage: StorageLike | null): PendingTrade[] {
  try {
    const raw = parseStored(storage, key(account, chainKey));
    const legacy = validTrade(parseStored(storage, LEGACY_KEY), true);
    const rows = (Array.isArray(raw) ? raw : []).map((row) => validTrade(row)).filter((row): row is PendingTrade => row !== null);
    if (legacy) rows.push(legacy);
    const seen = new Set<string>();
    return rows.filter((row) => {
      const hash = row.hash.toLowerCase();
      if (row.account.toLowerCase() !== account.toLowerCase() || row.chainKey !== chainKey || seen.has(hash)) return false;
      seen.add(hash);
      return true;
    }).sort((a, b) => a.sentAt - b.sentAt);
  } catch {
    return [];
  }
}

/** Unresolved broadcasts never expire merely because time has passed. */
export function readWalletPendingTrade(account: string, chainKey: ChainKey, storage = browserStorage()): PendingTrade | null {
  return readRows(account, chainKey, storage)[0] ?? null;
}

export function rememberPendingTrade(trade: PendingTrade, storage = browserStorage()): void {
  try {
    if (!storage) return;
    const rows = readRows(trade.account, trade.chainKey, storage);
    if (!rows.some((row) => row.hash.toLowerCase() === trade.hash.toLowerCase())) rows.push(trade);
    storage.setItem(key(trade.account, trade.chainKey), JSON.stringify(rows));
  } catch {
    /* The open page still waits for the transaction. */
  }
}

/** Remove only the resolved hash in this wallet and chain. */
export function forgetPendingTrade(hash: string | undefined, account: string, chainKey: ChainKey, storage = browserStorage()): void {
  if (!hash || !storage) return;
  try {
    const rows = readRows(account, chainKey, storage).filter((row) => row.hash.toLowerCase() !== hash.toLowerCase());
    storage.setItem(key(account, chainKey), JSON.stringify(rows));
    const legacy = validTrade(parseStored(storage, LEGACY_KEY), true);
    if (legacy?.hash.toLowerCase() === hash.toLowerCase() && legacy.account.toLowerCase() === account.toLowerCase() && legacy.chainKey === chainKey) {
      storage.removeItem(LEGACY_KEY);
    }
  } catch {
    /* Keep the record on storage errors. */
  }
}
