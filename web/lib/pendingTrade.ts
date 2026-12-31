import type { SentTransaction } from "./receipts.ts";

/**
 * The last trade this browser sent that X Layer had not confirmed yet. Reloading the page must not lose it:
 * an empty form with a ready Buy button invites someone to pay twice.
 */
export type PendingTrade = {
  hash: `0x${string}`;
  account: string;
  token: string;
  side: "buy" | "sell";
  /** What was paid, as shown, for the message once it is confirmed. */
  paid: string;
  /** OKB itself moved, not the pair coin. */
  native: boolean;
  sentAt: number;
  /** Block observed before the wallet was opened. Stored as a decimal string. */
  fromBlock?: string;
  nonce?: number;
  to?: string;
  data?: string;
  /** Call value in wei, as a decimal string. */
  value?: string;
};

const KEY = "okpad.trade.pending.v1";
/** Nothing on X Layer takes this long, so an older one was dropped or already seen in the wallet. */
const KEEP_MS = 30 * 60 * 1000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readPendingTrade(account: string, token: string, now = Date.now(), storage = browserStorage()): PendingTrade | null {
  try {
    const row = JSON.parse(storage?.getItem(KEY) ?? "null") as Partial<PendingTrade> | null;
    if (!row || typeof row.hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(row.hash)) return null;
    if (typeof row.account !== "string" || typeof row.token !== "string" || typeof row.sentAt !== "number" || typeof row.paid !== "string" || typeof row.native !== "boolean") return null;
    if (row.side !== "buy" && row.side !== "sell") return null;
    if (now - row.sentAt > KEEP_MS || row.account.toLowerCase() !== account.toLowerCase() || row.token.toLowerCase() !== token.toLowerCase()) return null;
    if (row.fromBlock !== undefined && (typeof row.fromBlock !== "string" || !/^[0-9]+$/.test(row.fromBlock))) return null;
    if (row.nonce !== undefined && (!Number.isSafeInteger(row.nonce) || row.nonce < 0)) return null;
    if (row.to !== undefined && (typeof row.to !== "string" || !/^0x[0-9a-f]{40}$/i.test(row.to))) return null;
    if (row.data !== undefined && (typeof row.data !== "string" || !/^0x[0-9a-f]*$/i.test(row.data))) return null;
    if (row.value !== undefined && (typeof row.value !== "string" || !/^[0-9]+$/.test(row.value))) return null;
    return row as PendingTrade;
  } catch {
    return null;
  }
}

export function rememberPendingTrade(trade: PendingTrade, storage = browserStorage()): void {
  try {
    storage?.setItem(KEY, JSON.stringify(trade));
  } catch {
    /* The page still waits for it while it is open. */
  }
}

/** The send hint saved with a pending trade, so a reload can scan from the block before the wallet send. */
export function pendingTradeHint(trade: PendingTrade): SentTransaction | undefined {
  if (trade.fromBlock === undefined || trade.nonce === undefined || !trade.to || trade.data === undefined || trade.value === undefined) return undefined;
  try {
    return {
      from: trade.account as `0x${string}`,
      nonce: trade.nonce,
      fromBlock: BigInt(trade.fromBlock),
      to: trade.to as `0x${string}`,
      data: trade.data as `0x${string}`,
      value: BigInt(trade.value),
    };
  } catch {
    return undefined;
  }
}

/** Forgets this one trade. A newer one that was sent meanwhile stays. */
export function forgetPendingTrade(hash: string | undefined, storage = browserStorage()): void {
  try {
    const row = JSON.parse(storage?.getItem(KEY) ?? "null") as Partial<PendingTrade> | null;
    if (hash && row?.hash === hash) storage?.removeItem(KEY);
  } catch {
    /* It expires by itself. */
  }
}
