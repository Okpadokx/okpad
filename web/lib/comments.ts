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

export interface CommentStorageAdapter {
  list(tokenAddress: Address, limit?: number): Promise<TokenComment[]>;
  add(comment: TokenComment): Promise<void>;
  hasNonce(author: Address, nonce: string, nowMs: number): Promise<boolean>;
  recordNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<void>;
  getAuthorTimestamps(author: Address, sinceMs: number): Promise<number[]>;
  recordAuthorTimestamp(author: Address, timestampMs: number, nowMs: number): Promise<void>;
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
  if (!isAddress(params.tokenAddress)) {
    throw new CommentValidationError("Invalid token address", 400);
  }
  if (!isAddress(params.author)) {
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
 * and bounded nonce / rate-limit maps so memory cannot be exhausted.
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
    // Refresh insertion order for LRU eviction when at MAX_TOKENS_TRACKED
    if (this.commentsByToken.has(key)) {
      this.commentsByToken.delete(key);
    } else if (this.commentsByToken.size >= MAX_TOKENS_TRACKED) {
      const oldestKey = this.commentsByToken.keys().next().value;
      if (oldestKey) this.commentsByToken.delete(oldestKey);
    }
    const next = [comment, ...existing].slice(0, MAX_COMMENTS_PER_TOKEN);
    this.commentsByToken.set(key, next);
  }

  async hasNonce(author: Address, nonce: string, nowMs: number): Promise<boolean> {
    const key = `${author.toLowerCase()}:${nonce}`;
    const exp = this.seenNonces.get(key);
    if (exp === undefined) return false;
    if (exp <= nowMs) {
      this.seenNonces.delete(key);
      return false;
    }
    return true;
  }

  async recordNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<void> {
    if (this.seenNonces.size >= MAX_NONCES_TRACKED) {
      for (const [k, exp] of this.seenNonces) {
        if (exp <= nowMs) this.seenNonces.delete(k);
      }
      while (this.seenNonces.size >= MAX_NONCES_TRACKED) {
        const oldest = this.seenNonces.keys().next().value;
        if (!oldest) break;
        this.seenNonces.delete(oldest);
      }
    }
    const key = `${author.toLowerCase()}:${nonce}`;
    this.seenNonces.set(key, expiresAtMs);
  }

  async getAuthorTimestamps(author: Address, sinceMs: number): Promise<number[]> {
    const key = author.toLowerCase();
    const list = this.authorTimestamps.get(key);
    if (!list) return [];
    const active = list.filter((ts) => ts >= sinceMs);
    if (active.length === 0) {
      this.authorTimestamps.delete(key);
    } else {
      this.authorTimestamps.set(key, active);
    }
    return active;
  }

  async recordAuthorTimestamp(author: Address, timestampMs: number, nowMs: number): Promise<void> {
    const key = author.toLowerCase();
    const cutoff = nowMs - RATE_LIMIT_HOUR_MS;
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
    const prev = (this.authorTimestamps.get(key) ?? []).filter((ts) => ts >= cutoff);
    prev.push(timestampMs);
    this.authorTimestamps.set(key, prev);
  }
}

/**
 * Optional Upstash / Vercel KV REST storage adapter.
 * Automatically activated when KV_REST_API_URL + KV_REST_API_TOKEN
 * (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) are configured.
 */
export class UpstashRestCommentStore implements CommentStorageAdapter {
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
  }

  async hasNonce(author: Address, nonce: string): Promise<boolean> {
    const key = `okpad:comment-nonce:${author.toLowerCase()}:${nonce}`;
    const res = await this.command(["EXISTS", key]);
    return Number(res) > 0;
  }

  async recordNonce(author: Address, nonce: string, expiresAtMs: number, nowMs: number): Promise<void> {
    const key = `okpad:comment-nonce:${author.toLowerCase()}:${nonce}`;
    const ttlMs = Math.max(1000, expiresAtMs - nowMs);
    await this.command(["SET", key, "1", "PX", ttlMs]);
  }

  async getAuthorTimestamps(author: Address, sinceMs: number): Promise<number[]> {
    const key = `okpad:comment-rl:${author.toLowerCase()}`;
    await this.command(["ZREMRANGEBYSCORE", key, "-inf", sinceMs - 1]);
    const res = (await this.command(["ZRANGEBYSCORE", key, sinceMs, "+inf"])) as string[] | null;
    if (!Array.isArray(res)) return [];
    return res
      .map((entry) => Number(entry.split(":")[0]))
      .filter((n) => Number.isFinite(n));
  }

  async recordAuthorTimestamp(author: Address, timestampMs: number): Promise<void> {
    const key = `okpad:comment-rl:${author.toLowerCase()}`;
    const member = `${timestampMs}:${Math.random().toString(36).slice(2, 10)}`;
    await this.command(["ZADD", key, timestampMs, member]);
    await this.command(["PEXPIRE", key, RATE_LIMIT_HOUR_MS + 60_000]);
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

/**
 * Verifies an EIP-191 wallet-signed comment submission and stores it.
 *
 * Security ordering:
 * 1. Validate all fields, timestamp replay window (±5 min), and signature format.
 * 2. Verify cryptographic EIP-191 signature BEFORE touching nonce or rate-limit state
 *    (so unauthenticated callers cannot exhaust a victim wallet's rate limit).
 * 3. Enforce single-use nonce replay protection.
 * 4. Enforce per-wallet rate limits (1/15s cooldown, 20/hr cap).
 * 5. Record nonce, rate-limit timestamp, and store comment in ring buffer.
 */
export async function verifyAndStoreComment(
  submission: CommentSubmission,
  options?: {
    store?: CommentStorageAdapter;
    nowMs?: number;
  },
): Promise<TokenComment> {
  if (!submission || typeof submission !== "object") {
    throw new CommentValidationError("Invalid request payload", 400);
  }
  if (!isAddress(submission.tokenAddress)) {
    throw new CommentValidationError("Invalid token address", 400);
  }
  if (!isAddress(submission.author)) {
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

  const alreadyUsed = await store.hasNonce(author, submission.nonce, nowMs);
  if (alreadyUsed) {
    throw new CommentValidationError("Replay detected: nonce already used", 409);
  }

  const recent = await store.getAuthorTimestamps(author, nowMs - RATE_LIMIT_HOUR_MS);
  if (recent.length > 0) {
    const latest = Math.max(...recent);
    if (nowMs - latest < RATE_LIMIT_COOLDOWN_MS) {
      const waitSec = Math.ceil((RATE_LIMIT_COOLDOWN_MS - (nowMs - latest)) / 1000);
      throw new CommentValidationError(`Rate limit: please wait ${waitSec}s before posting again`, 429);
    }
  }
  if (recent.length >= RATE_LIMIT_HOURLY_MAX) {
    throw new CommentValidationError(`Rate limit: maximum ${RATE_LIMIT_HOURLY_MAX} comments per hour per wallet`, 429);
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

  await store.recordNonce(author, submission.nonce, nowMs + REPLAY_WINDOW_MS * 2, nowMs);
  await store.recordAuthorTimestamp(author, nowMs, nowMs);
  await store.add(comment);

  return comment;
}
