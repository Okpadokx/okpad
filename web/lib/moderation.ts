/**
 * Token reports and owner-only hiding (plan item 23).
 *
 * Reports and hidden-token lists are stored in either:
 *  - Upstash / Vercel KV REST (KV_REST_API_URL + KV_REST_API_TOKEN or UPSTASH_REDIS_REST_*), or
 *  - a private Vercel Blob store (BLOB_READ_WRITE_TOKEN, access: "private").
 * Without that store, reports and hides are refused with a clear error instead of being
 * kept in memory, because in-memory data on serverless hosting is lost between requests.
 *
 * Hiding or unhiding a token requires an EIP-191 signature from the OKPad owner wallet.
 */
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import {
  admitReport,
  blobReportName,
  MAX_REPORTS_PER_REPORTER,
  MAX_REPORTS_PER_TOKEN,
  parseBlobReportName,
  pickFairReports,
  REPORTER_WINDOW_MS,
  type ReportMeta,
  type ReportOutcome,
} from "./reportPolicy.ts";

/** Deployer / owner wallet allowed to hide and unhide tokens. */
export const MODERATION_OWNER: Address = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A";
export const MODERATION_DOMAIN = "okpad.family";
export const MODERATION_REPLAY_WINDOW_MS = 5 * 60 * 1000;
export const MAX_REPORTS_STORED = 1000;
export const MAX_REPORT_DETAILS = 500;
/** Every storage request (KV REST or Vercel Blob) is aborted after this long. */
export const MODERATION_STORAGE_TIMEOUT_MS = 2_500;
/**
 * Public pages wait at most this long for the owner-hidden list. If storage is slower,
 * the page renders without the owner-hidden filter instead of hanging.
 */
export const HIDDEN_LIST_READ_BUDGET_MS = 1_500;
const HIDDEN_CACHE_MS = 30_000;
/** After a failed or slow read, do not retry storage on every request for this long. */
const HIDDEN_FAILURE_BACKOFF_MS = 5_000;

function storageSignal(): AbortSignal {
  return AbortSignal.timeout(MODERATION_STORAGE_TIMEOUT_MS);
}

export const REPORT_REASONS = ["scam", "impersonation", "offensive", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface TokenReport {
  id: string;
  tokenAddress: Address;
  reason: ReportReason;
  details: string;
  reporter: Address | null;
  createdAt: number;
}

export type ModerationAction = "hide" | "unhide";
/** Everything the owner can sign. The last three carry a detail: the settings, a comment id or an image id. */
export const OWNER_ACTIONS = ["hide", "unhide", "list", "site-control", "remove-comment", "block-image"] as const;
export type OwnerAction = (typeof OWNER_ACTIONS)[number];
const TOKEN_ACTIONS: ReadonlySet<string> = new Set(["hide", "unhide", "remove-comment"]);
const DETAIL_ACTIONS: ReadonlySet<string> = new Set(["site-control", "remove-comment", "block-image"]);
/** One line, so a detail can never add lines to the signed message. */
const DETAIL_RE = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,1200}$/;

export interface ModerationStore {
  /** Saves a report unless this token or this reporter already reached its cap. */
  addReport(report: TokenReport, reporterKey?: string): Promise<ReportOutcome>;
  listReports(limit: number): Promise<TokenReport[]>;
  listHidden(): Promise<Address[]>;
  setHidden(token: Address, hidden: boolean): Promise<void>;
  consumeNonce(nonce: string, ttlMs: number): Promise<boolean>;
  /** One small named document, such as the site's emergency switch. Null when it was never written. */
  readDoc(name: string): Promise<string | null>;
  writeDoc(name: string, text: string): Promise<void>;
}

export class ModerationError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ModerationError";
    this.status = status;
  }
}

const REPORTS_KEY = "okpad:reports";
const HIDDEN_KEY = "okpad:hidden-tokens";
const NONCE_PREFIX = "okpad:moderation-nonce:";
const DOC_PREFIX = "okpad:doc:";
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

const TOKEN_REPORTS_PREFIX = "okpad:reports:token:";
const REPORTED_TOKENS_KEY = "okpad:reports:tokens";

// Checks both caps and saves in one step, so parallel requests cannot slip past them.
const ADD_REPORT_SCRIPT = [
  "if ARGV[2]~='' and redis.call('EXISTS',KEYS[3])==1 then return 'duplicate' end",
  "if redis.call('LLEN',KEYS[1])>=tonumber(ARGV[3]) then return 'token-full' end",
  "if ARGV[2]~='' then",
  "if tonumber(redis.call('GET',KEYS[2]) or '0')>=tonumber(ARGV[4]) then return 'reporter-full' end",
  "if redis.call('INCR',KEYS[2])==1 then redis.call('PEXPIRE',KEYS[2],ARGV[5]) end",
  "redis.call('SET',KEYS[3],'1','PX',ARGV[5])",
  "end",
  "redis.call('LPUSH',KEYS[1],ARGV[1])",
  "redis.call('ZADD',KEYS[4],ARGV[6],ARGV[7])",
  "return 'saved'",
].join(" ");

// Reads every token's own list, newest token first, then reports saved before they were grouped by token.
const LIST_REPORTS_SCRIPT = [
  "local out={}",
  "for _,t in ipairs(redis.call('ZREVRANGE',KEYS[1],0,ARGV[1]-1)) do",
  "for _,r in ipairs(redis.call('LRANGE',ARGV[2]..t,0,-1)) do out[#out+1]=r end end",
  "for _,r in ipairs(redis.call('LRANGE',KEYS[2],0,ARGV[1]-1)) do out[#out+1]=r end",
  "return out",
].join(" ");

export class UpstashModerationStore implements ModerationStore {
  private readonly restUrl: string;
  private readonly restToken: string;

  constructor(restUrl: string, restToken: string) {
    this.restUrl = restUrl;
    this.restToken = restToken;
  }

  private async command(args: (string | number)[]): Promise<unknown> {
    const res = await fetch(this.restUrl, {
      method: "POST",
      headers: { Authorization: "Bearer " + this.restToken, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
      signal: AbortSignal.timeout(MODERATION_STORAGE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error("Storage request failed");
    const json = (await res.json()) as { result?: unknown; error?: string };
    if (json.error) throw new Error("Storage error");
    return json.result;
  }

  async addReport(report: TokenReport, reporterKey = ""): Promise<ReportOutcome> {
    const token = report.tokenAddress.toLowerCase();
    return (await this.command([
      "EVAL",
      ADD_REPORT_SCRIPT,
      4,
      TOKEN_REPORTS_PREFIX + token,
      "okpad:reports:reporter:" + reporterKey,
      "okpad:reports:once:" + token + ":" + reporterKey,
      REPORTED_TOKENS_KEY,
      JSON.stringify(report),
      reporterKey,
      MAX_REPORTS_PER_TOKEN,
      MAX_REPORTS_PER_REPORTER,
      REPORTER_WINDOW_MS,
      report.createdAt,
      token,
    ])) as ReportOutcome;
  }

  async listReports(limit: number): Promise<TokenReport[]> {
    const cap = Math.max(1, Math.min(limit, MAX_REPORTS_STORED));
    const rows = (await this.command([
      "EVAL", LIST_REPORTS_SCRIPT, 2, REPORTED_TOKENS_KEY, REPORTS_KEY, cap, TOKEN_REPORTS_PREFIX,
    ])) as string[] | null;
    const out: TokenReport[] = [];
    for (const row of rows ?? []) {
      try {
        out.push(JSON.parse(row) as TokenReport);
      } catch {
        /* skip malformed rows */
      }
    }
    return pickFairReports(out, cap, (r) => r.tokenAddress.toLowerCase());
  }

  async listHidden(): Promise<Address[]> {
    const rows = (await this.command(["SMEMBERS", HIDDEN_KEY])) as string[] | null;
    return (rows ?? []).filter((a) => isAddress(a)).map((a) => getAddress(a));
  }

  async setHidden(token: Address, hidden: boolean): Promise<void> {
    await this.command([hidden ? "SADD" : "SREM", HIDDEN_KEY, getAddress(token)]);
  }

  async consumeNonce(nonce: string, ttlMs: number): Promise<boolean> {
    const result = await this.command(["SET", NONCE_PREFIX + nonce, "1", "NX", "PX", ttlMs]);
    return result === "OK";
  }

  async readDoc(name: string): Promise<string | null> {
    const text = await this.command(["GET", DOC_PREFIX + name]);
    return typeof text === "string" ? text : null;
  }

  async writeDoc(name: string, text: string): Promise<void> {
    await this.command(["SET", DOC_PREFIX + name, text]);
  }
}

export interface BlobSdkLike {
  put(
    pathname: string,
    body: string,
    options: {
      access: "private";
      addRandomSuffix: boolean;
      allowOverwrite: boolean;
      contentType?: string;
      token: string;
      abortSignal?: AbortSignal;
    },
  ): Promise<{ url: string; pathname: string }>;
  get(
    pathname: string,
    options: { access: "private"; token: string; abortSignal?: AbortSignal; useCache?: boolean },
  ): Promise<{ stream: ReadableStream<Uint8Array> | null; statusCode?: number } | null>;
  list(options: {
    prefix?: string;
    limit?: number;
    cursor?: string;
    token: string;
    abortSignal?: AbortSignal;
  }): Promise<{ blobs: Array<{ url: string; pathname: string }>; cursor?: string; hasMore?: boolean }>;
  del(urlOrPathname: string | string[], options: { token: string; abortSignal?: AbortSignal }): Promise<void>;
}

const BLOB_REPORTS_PREFIX = "moderation/reports/";
const BLOB_HIDDEN_PREFIX = "moderation/hidden/";
const BLOB_NONCE_PREFIX = "moderation/nonces/";
const BLOB_DOC_PREFIX = "moderation/docs/";
const REPORT_LIST_MAX_PAGES = 5;

/**
 * Durable private storage backed by Vercel Blob (access: "private").
 * Every report, hidden-token marker, and replay-protection nonce is stored as its own
 * private blob so concurrent writes never clobber each other and reports are never publicly readable.
 */
export class VercelBlobModerationStore implements ModerationStore {
  private readonly token: string;
  private readonly sdkLoader: () => Promise<BlobSdkLike>;

  constructor(token: string, sdk?: BlobSdkLike) {
    this.token = token;
    this.sdkLoader = sdk
      ? async () => sdk
      : async () => (await import("@vercel/blob")) as unknown as BlobSdkLike;
  }

  /** Report file names, newest first. Caps are checked on names alone, without opening files. */
  private async reportNames(sdk: BlobSdkLike): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < REPORT_LIST_MAX_PAGES; page += 1) {
      const res = await sdk.list({ prefix: BLOB_REPORTS_PREFIX, limit: 1000, cursor, token: this.token, abortSignal: storageSignal() });
      for (const b of res.blobs) names.push(b.pathname.slice(BLOB_REPORTS_PREFIX.length));
      if (!res.hasMore || !res.cursor) break;
      cursor = res.cursor;
    }
    return names;
  }

  async addReport(report: TokenReport, reporterKey = ""): Promise<ReportOutcome> {
    const sdk = await this.sdkLoader();
    const stored = (await this.reportNames(sdk)).map(parseBlobReportName).filter((m): m is ReportMeta => m !== null);
    const outcome = admitReport(stored, { token: report.tokenAddress, reporterKey, createdAt: report.createdAt });
    if (outcome !== "saved") return outcome;
    const pathname = BLOB_REPORTS_PREFIX + blobReportName(report, reporterKey);
    await sdk.put(pathname, JSON.stringify(report), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: "application/json",
      token: this.token,
      abortSignal: storageSignal(),
    });
    return "saved";
  }

  async listReports(limit: number): Promise<TokenReport[]> {
    const sdk = await this.sdkLoader();
    const cap = Math.max(1, Math.min(limit, MAX_REPORTS_STORED));
    const names = pickFairReports(await this.reportNames(sdk), cap, (name) => parseBlobReportName(name)?.token ?? name);
    const out: TokenReport[] = [];
    const batchSize = 8;
    for (let i = 0; i < names.length; i += batchSize) {
      const slice = names.slice(i, i + batchSize);
      const loaded = await Promise.all(
        slice.map(async (name) => {
          try {
            const res = await sdk.get(BLOB_REPORTS_PREFIX + name, { access: "private", token: this.token, abortSignal: storageSignal() });
            if (!res || !res.stream) return null;
            const text = await new Response(res.stream).text();
            return JSON.parse(text) as TokenReport;
          } catch {
            return null;
          }
        }),
      );
      for (const item of loaded) if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out.slice(0, cap);
  }

  async listHidden(): Promise<Address[]> {
    const sdk = await this.sdkLoader();
    const { blobs } = await sdk.list({ prefix: BLOB_HIDDEN_PREFIX, limit: 1000, token: this.token, abortSignal: storageSignal() });
    const out: Address[] = [];
    for (const b of blobs) {
      const name = b.pathname.slice(BLOB_HIDDEN_PREFIX.length).replace(/\.json$/i, "");
      if (isAddress(name)) out.push(getAddress(name));
    }
    return out;
  }

  async setHidden(token: Address, hidden: boolean): Promise<void> {
    const sdk = await this.sdkLoader();
    const addr = getAddress(token);
    const pathname = `${BLOB_HIDDEN_PREFIX}${addr}.json`;
    if (hidden) {
      await sdk.put(pathname, JSON.stringify({ address: addr, hiddenAt: Date.now() }), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json",
        token: this.token,
        abortSignal: storageSignal(),
      });
    } else {
      // Deleting a missing file is not an error, so a failure here means the token is still hidden.
      await sdk.del(pathname, { token: this.token, abortSignal: storageSignal() });
    }
  }

  async consumeNonce(nonce: string, ttlMs: number): Promise<boolean> {
    const sdk = await this.sdkLoader();
    const safeNonce = nonce.replace(/[^a-zA-Z0-9_-]/g, "");
    const pathname = `${BLOB_NONCE_PREFIX}${safeNonce}.json`;
    try {
      await sdk.put(
        pathname,
        JSON.stringify({ usedAt: Date.now(), expiresAt: Date.now() + ttlMs }),
        {
          access: "private",
          addRandomSuffix: false,
          allowOverwrite: false,
          contentType: "application/json",
          token: this.token,
          abortSignal: storageSignal(),
        },
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already exists|conflict|409|overwrite/i.test(msg)) return false;
      throw err;
    }
  }

  async readDoc(name: string): Promise<string | null> {
    const sdk = await this.sdkLoader();
    const res = await sdk.get(`${BLOB_DOC_PREFIX}${name}.json`, { access: "private", token: this.token, useCache: false, abortSignal: storageSignal() });
    return res?.stream ? new Response(res.stream).text() : null;
  }

  async writeDoc(name: string, text: string): Promise<void> {
    const sdk = await this.sdkLoader();
    await sdk.put(`${BLOB_DOC_PREFIX}${name}.json`, text, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      token: this.token,
      abortSignal: storageSignal(),
    });
  }
}

/** In-memory store for tests only. Never used in production because it is not durable. */
export class MemoryModerationStore implements ModerationStore {
  reports: TokenReport[] = [];
  hidden = new Set<string>();
  nonces = new Set<string>();
  private metas: ReportMeta[] = [];
  async addReport(report: TokenReport, reporterKey = ""): Promise<ReportOutcome> {
    const meta = { token: report.tokenAddress, reporterKey, createdAt: report.createdAt };
    const outcome = admitReport(this.metas, meta);
    if (outcome !== "saved") return outcome;
    this.metas.push(meta);
    this.reports.unshift(report);
    return "saved";
  }
  async listReports(limit: number) {
    return pickFairReports(this.reports, limit, (r) => r.tokenAddress.toLowerCase());
  }
  async listHidden() {
    return [...this.hidden].map((a) => getAddress(a));
  }
  async setHidden(token: Address, hidden: boolean) {
    if (hidden) this.hidden.add(getAddress(token));
    else this.hidden.delete(getAddress(token));
  }
  async consumeNonce(nonce: string, _ttlMs?: number) {
    if (this.nonces.has(nonce)) return false;
    this.nonces.add(nonce);
    return true;
  }
  docs = new Map<string, string>();
  async readDoc(name: string) {
    return this.docs.get(name) ?? null;
  }
  async writeDoc(name: string, text: string) {
    this.docs.set(name, text);
  }
}

let overrideStore: ModerationStore | null | undefined;

/** Test hook. */
export function setModerationStoreForTests(store: ModerationStore | null | undefined) {
  overrideStore = store;
}

/** Returns the durable store, or null when neither KV nor private Vercel Blob storage is configured. */
export function getModerationStore(): ModerationStore | null {
  if (overrideStore !== undefined) return overrideStore;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new UpstashModerationStore(url, token);
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (blobToken) return new VercelBlobModerationStore(blobToken);
  return null;
}

export function sanitizeReportDetails(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new ModerationError("Details must be text");
  const cleaned = raw.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").trim();
  if (cleaned.length > MAX_REPORT_DETAILS) throw new ModerationError("Details cannot exceed " + MAX_REPORT_DETAILS + " characters");
  return cleaned;
}

export function buildReport(input: { tokenAddress: unknown; reason: unknown; details?: unknown; reporter?: unknown }, nowMs = Date.now()): TokenReport {
  if (typeof input.tokenAddress !== "string" || !isAddress(input.tokenAddress) || /^0x0{40}$/i.test(input.tokenAddress)) {
    throw new ModerationError("Invalid token address");
  }
  if (typeof input.reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(input.reason)) {
    throw new ModerationError("Choose a report reason");
  }
  let reporter: Address | null = null;
  if (typeof input.reporter === "string" && input.reporter) {
    if (!isAddress(input.reporter)) throw new ModerationError("Invalid reporter address");
    reporter = getAddress(input.reporter);
  }
  return {
    id: nowMs.toString(36) + "-" + Math.random().toString(36).slice(2, 10),
    tokenAddress: getAddress(input.tokenAddress),
    reason: input.reason as ReportReason,
    details: sanitizeReportDetails(input.details),
    reporter,
    createdAt: nowMs,
  };
}

export function buildModerationMessage(p: {
  action: OwnerAction;
  tokenAddress: string;
  timestamp: number;
  nonce: string;
  detail?: string;
}): string {
  return [
    "OKPad Moderation",
    "Domain: " + MODERATION_DOMAIN,
    "Action: " + p.action,
    "Token: " + (p.tokenAddress ? getAddress(p.tokenAddress) : "none"),
    ...(p.detail ? ["Detail: " + p.detail] : []),
    "Timestamp: " + p.timestamp,
    "Nonce: " + p.nonce,
  ].join("\n");
}

export interface SignedModerationRequest {
  action: unknown;
  tokenAddress?: unknown;
  timestamp: unknown;
  nonce: unknown;
  signature: unknown;
  detail?: unknown;
}

const NONCE_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const SIG_RE = /^0x[0-9a-fA-F]{130}$/;

/**
 * Verifies an owner-signed moderation request. Throws ModerationError unless the signature
 * recovers to MODERATION_OWNER, is fresh, and the nonce has not been used before.
 */
export async function verifyOwnerRequest(
  req: SignedModerationRequest,
  store: ModerationStore,
  nowMs = Date.now(),
  /** Only tests pass another wallet. */
  owner: Address = MODERATION_OWNER,
): Promise<{ action: OwnerAction; tokenAddress: Address | null; detail: string }> {
  const action = OWNER_ACTIONS.find((name) => name === req.action);
  if (!action) throw new ModerationError("Unknown action");
  let detail = "";
  if (DETAIL_ACTIONS.has(action)) {
    if (typeof req.detail !== "string" || !DETAIL_RE.test(req.detail)) throw new ModerationError("Invalid detail");
    detail = req.detail;
  }
  let tokenAddress: Address | null = null;
  if (TOKEN_ACTIONS.has(action)) {
    if (typeof req.tokenAddress !== "string" || !isAddress(req.tokenAddress)) throw new ModerationError("Invalid token address");
    tokenAddress = getAddress(req.tokenAddress);
  }
  if (!Number.isSafeInteger(req.timestamp) || Math.abs(nowMs - (req.timestamp as number)) > MODERATION_REPLAY_WINDOW_MS) {
    throw new ModerationError("Signature expired. Sign again.");
  }
  if (typeof req.nonce !== "string" || !NONCE_RE.test(req.nonce)) throw new ModerationError("Invalid nonce");
  if (typeof req.signature !== "string" || !SIG_RE.test(req.signature)) throw new ModerationError("Invalid signature", 401);

  const message = buildModerationMessage({
    action,
    tokenAddress: tokenAddress ?? "",
    timestamp: req.timestamp as number,
    nonce: req.nonce,
    detail,
  });
  let ok = false;
  try {
    ok = await verifyMessage({ address: owner, message, signature: req.signature as Hex });
  } catch {
    ok = false;
  }
  if (!ok) throw new ModerationError("Only the OKPad owner wallet can do this", 403);
  const fresh = await store.consumeNonce(req.nonce, MODERATION_REPLAY_WINDOW_MS * 2);
  if (!fresh) throw new ModerationError("This signature was already used", 409);
  return { action, tokenAddress, detail };
}

let hiddenCache: { value: Set<string>; expires: number } | null = null;
let hiddenInflight: Promise<Set<string>> | null = null;
let hiddenRetryAfter = 0;
/** Bumped whenever the cache is cleared, so a read started before the clear cannot refill it. */
let hiddenGeneration = 0;

type HiddenLoader = (store: ModerationStore) => Promise<Address[]>;

function refreshOwnerHidden(store: ModerationStore, load: HiddenLoader): Promise<Set<string>> {
  if (!hiddenInflight) {
    const generation = hiddenGeneration;
    const task: Promise<Set<string>> = Promise.resolve()
      .then(() => load(store))
      .then((list) => {
        if (generation !== hiddenGeneration) return new Set(list.map((a) => a.toLowerCase()));
        const value = new Set(list.map((a) => a.toLowerCase()));
        hiddenCache = { value, expires: Date.now() + HIDDEN_CACHE_MS };
        hiddenRetryAfter = 0;
        return value;
      })
      .catch(() => {
        if (generation === hiddenGeneration) hiddenRetryAfter = Date.now() + HIDDEN_FAILURE_BACKOFF_MS;
        return hiddenCache?.value ?? new Set<string>();
      })
      .finally(() => {
        if (hiddenInflight === task) hiddenInflight = null;
      });
    hiddenInflight = task;
  }
  return hiddenInflight;
}

function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/**
 * Lower-cased addresses hidden by the owner. Empty when storage is not configured or fails.
 * Fails open and never waits longer than HIDDEN_LIST_READ_BUDGET_MS, so a storage outage
 * cannot hang the server-rendered homepage or /api/snapshot. A read that finishes after the
 * budget still fills the cache for later requests.
 */
export async function readOwnerHiddenTokens(load: HiddenLoader = (store) => store.listHidden()): Promise<Set<string>> {
  const store = getModerationStore();
  if (!store) return new Set();
  const now = Date.now();
  if (hiddenCache && hiddenCache.expires > now) return hiddenCache.value;
  const fallback = () => hiddenCache?.value ?? new Set<string>();
  // Backing off after a slow or failed read: answer at once, even if the slow read is still pending.
  if (hiddenRetryAfter > now) return fallback();
  const result = await settleWithin(refreshOwnerHidden(store, load), HIDDEN_LIST_READ_BUDGET_MS);
  if (result === undefined) {
    // Storage did not answer within the budget: back off and serve the last known list (or none).
    if (hiddenRetryAfter <= Date.now()) hiddenRetryAfter = Date.now() + HIDDEN_FAILURE_BACKOFF_MS;
    return fallback();
  }
  return result;
}

export function clearOwnerHiddenCache() {
  hiddenCache = null;
  hiddenRetryAfter = 0;
  hiddenInflight = null;
  hiddenGeneration++;
}

/** Filters out any token whose address is in the hidden set (case-insensitive). */
export function filterModeratedTokens<T extends { address: string }>(
  tokens: readonly T[],
  hiddenAddresses: Iterable<string>,
): T[] {
  const hidden = new Set<string>();
  for (const addr of hiddenAddresses) hidden.add(addr.toLowerCase());
  if (hidden.size === 0) return [...tokens];
  return tokens.filter((t) => !hidden.has(t.address.toLowerCase()));
}
