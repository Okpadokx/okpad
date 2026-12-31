import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";

export const COMMENTS_DOMAIN = "okpad.family";
export const MIN_COMMENT_LENGTH = 1;
export const MAX_COMMENT_LENGTH = 500;
export const REPLAY_WINDOW_MS = 5 * 60 * 1000;
export const RATE_LIMIT_COOLDOWN_MS = 15 * 1000;
export const RATE_LIMIT_HOURLY_MAX = 20;
export const RATE_LIMIT_HOUR_MS = 60 * 60 * 1000;
export const MAX_COMMENTS_PER_TOKEN = 200;
export const MAX_TOKENS_TRACKED = 500;
export const MAX_NONCES_TRACKED = 10_000;
export const MAX_RATE_LIMIT_WALLETS = 5_000;
export const COMMENT_LIST_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const NONCE_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/;
// ASCII control characters (except \n and \t) and Unicode bidirectional overrides/isolates
const CONTROL_AND_BIDI_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

export interface TokenComment {
  id: string;
  tokenAddress: Address;
  author: Address;
  body: string;
  timestamp: number;
  nonce: string;
  signature: Hex;
}

export interface CommentSubmission {
  tokenAddress: string;
  author: string;
  body: string;
  timestamp: number;
  nonce: string;
  signature: string;
}

export type RateLimitConsumeResult =
  | { allowed: true }
  | { allowed: false; reason: string };

export interface CommentStorageAdapter {
  list(tokenAddress: Address, limit?: number): Promise<TokenComment[]>;
  add(comment: TokenComment): Promise<void>;
  /** Atomically claims a single-use nonce; returns true if newly claimed, false if already seen. */
  consumeNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean>;
  /** Atomically enforces cooldown & hourly cap and records the slot if allowed. */
  consumeRateLimitSlot(author: Address, nowMs: number): Promise<RateLimitConsumeResult>;
  /** Deletes one comment. False when it does not exist. */
  remove(tokenAddress: Address, id: string): Promise<boolean>;
}

export class CommentValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "CommentValidationError";
    this.status = status;
  }
}

export function isValidNonce(nonce: unknown): nonce is string {
  return typeof nonce === "string" && NONCE_RE.test(nonce);
}

export function isValidNonZeroAddress(addr: unknown): addr is Address {
  if (typeof addr !== "string" || !isAddress(addr)) return false;
  return getAddress(addr) !== ZERO_ADDRESS;
}

const LINK_ENDINGS =
  "com|net|org|io|xyz|app|fun|family|finance|site|online|top|live|link|me|gg|co|dev|info|pro|vip|club|shop|store|win|bet|cash|money|exchange|network|world|space|website|click|lol|wtf|ai|cc|to|ru|cn|pw|su|tk|ly|gd|page|tech|trade|zone|tools|claims|claim|airdrop|eth|crypto";
const LINK_RE = new RegExp(
  "(?:https?|hxxps?|wss?|ipfs|javascript)\\s*:|\\btg\\s*:\\s*/|\\bdata\\s*:\\s*[a-z]+/|\\bwww\\s*\\.|xn--|[\\p{L}\\p{N}-]\\s?(?:\\.|\\(dot\\)|\\[dot\\]|\\[\\.\\]|\\(\\.\\))\\s?(?:" + LINK_ENDINGS + ")(?![\\p{L}\\p{N}])(?:\\s?[/?:#]|(?=\\s|$|[^\\p{L}\\p{N}\\s]))",
  "iu",
);

/** True when text holds a web address, also one written as "example [dot] com" or with styled letters. */
export function containsLink(text: string): boolean {
  const plain = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/[\u3002\uff61\u2024\ufe52]/g, ".");
  // "sold. To me" is a sentence, so a space around the dot only counts next to a path or a bracketed dot.
  return LINK_RE.test(plain.replace(/\.\s+/g, ".  "));
}

/**
 * Strips control/bidi characters, normalizes line endings, trims whitespace,
 * and enforces the 1–500 character plain-text bound.
 */
export function sanitizeCommentBody(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new CommentValidationError("Comment body must be a string", 400);
  }
  const cleaned = raw
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_AND_BIDI_RE, "")
    .trim();

  if (cleaned.length < MIN_COMMENT_LENGTH) {
    throw new CommentValidationError("Comment cannot be empty", 400);
  }
  if (cleaned.length > MAX_COMMENT_LENGTH) {
    throw new CommentValidationError(`Comment cannot exceed ${MAX_COMMENT_LENGTH} characters`, 400);
  }
  if (containsLink(cleaned)) {
    throw new CommentValidationError("Links aren't allowed in comments, because fake claim pages spread that way. Remove the link and try again.", 400);
  }
  return cleaned;
}

/**
 * Canonical EIP-191 signable message format for OKPad token comments/theses.
 * Binds domain, token address, author address, timestamp, nonce, and exact body.
 */
export function buildCommentSignMessage(params: {
  tokenAddress: string;
  author: string;
  body: string;
  timestamp: number;
  nonce: string;
}): string {
  if (!isValidNonZeroAddress(params.tokenAddress)) {
    throw new CommentValidationError("Invalid token address", 400);
  }
  if (!isValidNonZeroAddress(params.author)) {
    throw new CommentValidationError("Invalid author address", 400);
  }
  if (!Number.isSafeInteger(params.timestamp) || params.timestamp <= 0) {
    throw new CommentValidationError("Invalid timestamp", 400);
  }
  if (!isValidNonce(params.nonce)) {
    throw new CommentValidationError("Invalid nonce (must be 8-64 alphanumeric/dash/underscore chars)", 400);
  }
  const token = getAddress(params.tokenAddress);
  const author = getAddress(params.author);
  const body = sanitizeCommentBody(params.body);

  return [
    "OKPad Token Thesis",
    `Domain: ${COMMENTS_DOMAIN}`,
    `Token: ${token}`,
    `Author: ${author}`,
    `Timestamp: ${params.timestamp}`,
    `Nonce: ${params.nonce}`,
    "",
    body,
  ].join("\n");
}

/**
 * Bounded in-memory comment store with ring-buffer eviction per token
 * and synchronous single-tick atomic nonce & rate-limit consumption.
 */
export class InMemoryCommentStore implements CommentStorageAdapter {
  private readonly commentsByToken = new Map<string, TokenComment[]>();
  private readonly seenNonces = new Map<string, number>();
  private readonly authorTimestamps = new Map<string, number[]>();

  async list(tokenAddress: Address, limit = 50): Promise<TokenComment[]> {
    const key = tokenAddress.toLowerCase();
    const list = this.commentsByToken.get(key) ?? [];
    const safeLimit = Math.max(1, Math.min(limit, MAX_COMMENTS_PER_TOKEN));
    return list.slice(0, safeLimit);
  }

  async add(comment: TokenComment): Promise<void> {
    const key = comment.tokenAddress.toLowerCase();
    const existing = this.commentsByToken.get(key) ?? [];
    if (this.commentsByToken.has(key)) {
      this.commentsByToken.delete(key);
    } else if (this.commentsByToken.size >= MAX_TOKENS_TRACKED) {
      const oldestKey = this.commentsByToken.keys().next().value;
      if (oldestKey) this.commentsByToken.delete(oldestKey);
    }
    const next = [comment, ...existing].slice(0, MAX_COMMENTS_PER_TOKEN);
    this.commentsByToken.set(key, next);
  }

  async remove(tokenAddress: Address, id: string): Promise<boolean> {
    const key = tokenAddress.toLowerCase();
    const list = this.commentsByToken.get(key) ?? [];
    const next = list.filter((row) => row.id !== id);
    if (next.length === list.length) return false;
    this.commentsByToken.set(key, next);
    return true;
  }

  consumeNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean> {
    // Synchronous check-and-insert before any await prevents TOCTOU replay races.
    const key = `${author.toLowerCase()}:${nonce}`;
    const existingExp = this.seenNonces.get(key);
    if (existingExp !== undefined && existingExp > nowMs) {
      return Promise.resolve(false);
    }
    if (existingExp !== undefined) {
      this.seenNonces.delete(key);
    } else if (this.seenNonces.size >= MAX_NONCES_TRACKED) {
      for (const [k, exp] of this.seenNonces) {
        if (exp <= nowMs) this.seenNonces.delete(k);
      }
      while (this.seenNonces.size >= MAX_NONCES_TRACKED) {
        const oldest = this.seenNonces.keys().next().value;
        if (!oldest) break;
        this.seenNonces.delete(oldest);
      }
    }
    this.seenNonces.set(key, expiresAtMs);
    return Promise.resolve(true);
  }

  consumeRateLimitSlot(author: Address, nowMs: number): Promise<RateLimitConsumeResult> {
    // Synchronous check-and-insert before any await prevents concurrent rate-limit bypasses.
    const key = author.toLowerCase();
    const cutoff = nowMs - RATE_LIMIT_HOUR_MS;
    const existing = this.authorTimestamps.get(key) ?? [];
    const active = existing.filter((ts) => ts >= cutoff);

    if (active.length > 0) {
      const latest = Math.max(...active);
      if (nowMs - latest < RATE_LIMIT_COOLDOWN_MS) {
        const waitSec = Math.ceil((RATE_LIMIT_COOLDOWN_MS - (nowMs - latest)) / 1000);
        return Promise.resolve({
          allowed: false,
          reason: `Rate limit: please wait ${waitSec}s before posting again`,
        });
      }
    }
    if (active.length >= RATE_LIMIT_HOURLY_MAX) {
      return Promise.resolve({
        allowed: false,
        reason: `Rate limit: maximum ${RATE_LIMIT_HOURLY_MAX} comments per hour per wallet`,
      });
    }

    if (!this.authorTimestamps.has(key) && this.authorTimestamps.size >= MAX_RATE_LIMIT_WALLETS) {
      for (const [k, list] of this.authorTimestamps) {
        if (list.every((ts) => ts < cutoff)) this.authorTimestamps.delete(k);
      }
      while (this.authorTimestamps.size >= MAX_RATE_LIMIT_WALLETS) {
        const oldest = this.authorTimestamps.keys().next().value;
        if (!oldest) break;
        this.authorTimestamps.delete(oldest);
      }
    }

    active.push(nowMs);
    this.authorTimestamps.set(key, active);
    return Promise.resolve({ allowed: true });
  }
}

/**
 * Optional Upstash / Vercel KV REST storage adapter.
 * Automatically activated when KV_REST_API_URL + KV_REST_API_TOKEN
 * (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) are configured.
 *
 * Uses atomic Redis SET ... NX for single-use nonce consumption and cooldown locking,
 * and sets a 90-day TTL on per-token comment lists so Redis memory stays bounded.
 */
export class UpstashRestCommentStore implements CommentStorageAdapter {
  private readonly restUrl: string;
  private readonly restToken: string;

  constructor(restUrl: string, restToken: string) {
    this.restUrl = restUrl;
    this.restToken = restToken;
  }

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
    if (!res.ok) {
      throw new Error(`Comment KV request failed (${res.status})`);
    }
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) {
      throw new Error(`Comment KV error: ${payload.error}`);
    }
    return payload.result;
  }

  async list(tokenAddress: Address, limit = 50): Promise<TokenComment[]> {
    const safeLimit = Math.max(1, Math.min(limit, MAX_COMMENTS_PER_TOKEN));
    const key = `okpad:comments:${tokenAddress.toLowerCase()}`;
    const raw = (await this.command(["LRANGE", key, 0, safeLimit - 1])) as string[] | null;
    if (!Array.isArray(raw)) return [];
    const parsed: TokenComment[] = [];
    for (const item of raw) {
      try {
        parsed.push(JSON.parse(item) as TokenComment);
      } catch {
        // Skip malformed entry
      }
    }
    return parsed;
  }

  async add(comment: TokenComment): Promise<void> {
    const key = `okpad:comments:${comment.tokenAddress.toLowerCase()}`;
    await this.command(["LPUSH", key, JSON.stringify(comment)]);
    await this.command(["LTRIM", key, 0, MAX_COMMENTS_PER_TOKEN - 1]);
    await this.command(["EXPIRE", key, COMMENT_LIST_TTL_SECONDS]);
  }

  async remove(tokenAddress: Address, id: string): Promise<boolean> {
    const key = `okpad:comments:${tokenAddress.toLowerCase()}`;
    const rows = (await this.command(["LRANGE", key, 0, -1])) as string[] | null;
    let removed = 0;
    for (const row of rows ?? []) {
      try {
        if ((JSON.parse(row) as TokenComment).id === id) removed += Number(await this.command(["LREM", key, 0, row]));
      } catch {
        // Skip malformed entry
      }
    }
    return removed > 0;
  }

  async consumeNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean> {
    const key = `okpad:comment-nonce:${author.toLowerCase()}:${nonce}`;
    const ttlMs = Math.max(1000, expiresAtMs - nowMs);
    const res = await this.command(["SET", key, "1", "PX", ttlMs, "NX"]);
    return res === "OK";
  }

  async consumeRateLimitSlot(author: Address, nowMs: number): Promise<RateLimitConsumeResult> {
    const cooldownKey = `okpad:comment-cd:${author.toLowerCase()}`;
    const lock = await this.command(["SET", cooldownKey, "1", "PX", RATE_LIMIT_COOLDOWN_MS, "NX"]);
    if (lock !== "OK") {
      const waitSec = Math.ceil(RATE_LIMIT_COOLDOWN_MS / 1000);
      return {
        allowed: false,
        reason: `Rate limit: please wait ${waitSec}s before posting again`,
      };
    }

    const rlKey = `okpad:comment-rl:${author.toLowerCase()}`;
    const sinceMs = nowMs - RATE_LIMIT_HOUR_MS;
    await this.command(["ZREMRANGEBYSCORE", rlKey, "-inf", sinceMs - 1]);
    const count = Number(await this.command(["ZCARD", rlKey]));
    if (Number.isFinite(count) && count >= RATE_LIMIT_HOURLY_MAX) {
      return {
        allowed: false,
        reason: `Rate limit: maximum ${RATE_LIMIT_HOURLY_MAX} comments per hour per wallet`,
      };
    }

    const member = `${nowMs}:${Math.random().toString(36).slice(2, 10)}`;
    await this.command(["ZADD", rlKey, nowMs, member]);
    await this.command(["PEXPIRE", rlKey, RATE_LIMIT_HOUR_MS + 60_000]);
    return { allowed: true };
  }
}

export function createInMemoryCommentStore(): InMemoryCommentStore {
  return new InMemoryCommentStore();
}

const globalForComments = globalThis as unknown as {
  __okpadCommentStore?: CommentStorageAdapter;
};

export function getDefaultCommentStore(): CommentStorageAdapter {
  if (!globalForComments.__okpadCommentStore) {
    const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
    const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
    if (kvUrl && kvToken) {
      globalForComments.__okpadCommentStore = new UpstashRestCommentStore(kvUrl, kvToken);
    } else {
      globalForComments.__okpadCommentStore = new InMemoryCommentStore();
    }
  }
  return globalForComments.__okpadCommentStore;
}

/** False when comments live in one server's memory only, where they disappear with that server. */
export function commentsArePermanent(store: CommentStorageAdapter = getDefaultCommentStore()): boolean {
  return !(store instanceof InMemoryCommentStore);
}

const COMMENTS_FRESH_MS = 10_000;
const MAX_COMMENT_CACHE = 500;
const listCache = new Map<string, { rows: TokenComment[]; until: number }>();
const listInflight = new Map<string, Promise<TokenComment[]>>();

/**
 * Newest comments of one token. Every token page asks for them, so storage is read at most once per ten
 * seconds and token on each server. While storage fails, the last list stays.
 */
export async function readComments(tokenAddress: Address, limit = 50): Promise<TokenComment[]> {
  const key = tokenAddress.toLowerCase();
  const hit = listCache.get(key);
  if (hit && hit.until > Date.now()) return hit.rows.slice(0, limit);
  let pending = listInflight.get(key);
  if (!pending) {
    pending = getDefaultCommentStore()
      .list(tokenAddress, 100)
      .catch((error: unknown) => {
        if (hit) return hit.rows;
        throw error;
      })
      .then((rows) => {
        if (listCache.size >= MAX_COMMENT_CACHE) listCache.delete(listCache.keys().next().value!);
        listCache.set(key, { rows, until: Date.now() + COMMENTS_FRESH_MS });
        return rows;
      })
      .finally(() => listInflight.delete(key));
    listInflight.set(key, pending);
  }
  return (await pending).slice(0, limit);
}

/** The next read asks storage again. The old list is kept in case storage fails, without a removed comment. */
export function commentsChanged(tokenAddress: Address, removedId?: string): void {
  const key = tokenAddress.toLowerCase();
  const hit = listCache.get(key);
  if (hit) listCache.set(key, { rows: hit.rows.filter((row) => row.id !== removedId), until: 0 });
}

/** Owner takedown. */
export async function removeStoredComment(tokenAddress: Address, id: string): Promise<boolean> {
  const removed = await getDefaultCommentStore().remove(tokenAddress, id);
  if (removed) commentsChanged(tokenAddress, id);
  return removed;
}

/**
 * Verifies an EIP-191 wallet-signed comment submission and stores it.
 *
 * Security ordering:
 * 1. Validate all fields (including non-zero token/author addresses), timestamp replay window (±5 min), and signature format.
 * 2. Verify cryptographic EIP-191 signature BEFORE touching nonce or rate-limit state
 *    (so unauthenticated callers cannot exhaust a victim wallet's rate limit).
 * 3. Atomically claim the single-use nonce (SET ... NX / synchronous in-memory check-and-set).
 * 4. Atomically claim the per-wallet rate-limit slot (1/15s cooldown, 20/hr cap).
 * 5. Persist the comment into the bounded ring buffer (with 90-day Redis TTL).
 */
export async function verifyAndStoreComment(
  submission: CommentSubmission,
  options?: {
    store?: CommentStorageAdapter;
    nowMs?: number;
  },
  /** Runs once the signature is proven, so unsigned requests cannot use up a shared limit. */
  beforeStore?: () => Promise<void>,
): Promise<TokenComment> {
  if (!submission || typeof submission !== "object") {
    throw new CommentValidationError("Invalid request payload", 400);
  }
  if (!isValidNonZeroAddress(submission.tokenAddress)) {
    throw new CommentValidationError("Invalid token address", 400);
  }
  if (!isValidNonZeroAddress(submission.author)) {
    throw new CommentValidationError("Invalid author address", 400);
  }
  if (typeof submission.signature !== "string" || !SIGNATURE_RE.test(submission.signature)) {
    throw new CommentValidationError("Invalid signature format", 400);
  }
  if (!Number.isSafeInteger(submission.timestamp) || submission.timestamp <= 0) {
    throw new CommentValidationError("Invalid timestamp", 400);
  }
  if (!isValidNonce(submission.nonce)) {
    throw new CommentValidationError("Invalid nonce", 400);
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (Math.abs(nowMs - submission.timestamp) > REPLAY_WINDOW_MS) {
    throw new CommentValidationError("Signature timestamp expired (must be within ±5 minutes)", 400);
  }

  const tokenAddress = getAddress(submission.tokenAddress);
  const author = getAddress(submission.author);
  const body = sanitizeCommentBody(submission.body);
  const signature = submission.signature as Hex;

  const message = buildCommentSignMessage({
    tokenAddress,
    author,
    body,
    timestamp: submission.timestamp,
    nonce: submission.nonce,
  });

  let valid = false;
  try {
    valid = await verifyMessage({
      address: author,
      message,
      signature,
    });
  } catch {
    valid = false;
  }

  if (!valid) {
    throw new CommentValidationError("Invalid wallet signature", 401);
  }

  const store = options?.store ?? getDefaultCommentStore();
  await beforeStore?.();

  const nonceClaimed = await store.consumeNonce(author, submission.nonce, nowMs + REPLAY_WINDOW_MS * 2, nowMs);
  if (!nonceClaimed) {
    throw new CommentValidationError("Replay detected: nonce already used", 409);
  }

  const slot = await store.consumeRateLimitSlot(author, nowMs);
  if (!slot.allowed) {
    throw new CommentValidationError(slot.reason, 429);
  }

  const comment: TokenComment = {
    id: `${submission.timestamp}-${submission.nonce}`,
    tokenAddress,
    author,
    body,
    timestamp: submission.timestamp,
    nonce: submission.nonce,
    signature,
  };

  await store.add(comment);

  return comment;
}
