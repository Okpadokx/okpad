import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DecodedBuybackEvent,
  DecodedDividendEvent,
  DecodedFeeRoutedEvent,
  DecodedLaunchFeeEvent,
  DecodedSwapEvent,
  MetricsStorageKind,
} from "./types.ts";

export type MetricsCheckpoint = {
  version: 1;
  scopeKey: string;
  oldestScanned: bigint;
  newestScanned: bigint;
  completeHistory: boolean;
  feeRouted: Array<[string, DecodedFeeRoutedEvent]>;
  swaps: Array<[string, DecodedSwapEvent]>;
  buybacks: Array<[string, DecodedBuybackEvent]>;
  launchFeeUpdates: Array<[string, DecodedLaunchFeeEvent]>;
  dividendEvents: Array<[string, DecodedDividendEvent]>;
  /** Daily swap totals for swaps older than the raw retention window (compact snapshots). */
  swapRollups?: SwapRollup[];
  savedAtMs: number;
};

/**
 * Aggregated swaps for one UTC day, one launched token. Used so published snapshots stay
 * small: raw swaps are only kept for the recent window needed by the 24h figures.
 */
export type SwapRollup = {
  date: string;
  token: string;
  quote: string;
  quoteVolume: bigint;
  trades: number;
};

export interface MetricsCheckpointStore {
  readonly kind: MetricsStorageKind;
  load(scopeKey: string): Promise<MetricsCheckpoint | null>;
  save(checkpoint: MetricsCheckpoint): Promise<void>;
}

type SerializedCheckpoint = {
  version: 1;
  scopeKey: string;
  oldestScanned: string;
  newestScanned: string;
  completeHistory: boolean;
  feeRouted: Array<[string, Omit<DecodedFeeRoutedEvent, "totalFee" | "creatorShare" | "treasuryShare" | "buybackShare" | "blockNumber"> & {
    totalFee: string;
    creatorShare: string;
    treasuryShare: string;
    buybackShare: string;
    blockNumber: string;
  }]>;
  swaps: Array<[string, Omit<DecodedSwapEvent, "quoteVolume" | "blockNumber"> & {
    quoteVolume: string;
    blockNumber: string;
  }]>;
  buybacks: Array<[string, Omit<DecodedBuybackEvent, "spent" | "okbEquivalent" | "tokensBurned" | "blockNumber"> & {
    spent: string;
    okbEquivalent: string;
    tokensBurned: string;
    blockNumber: string;
  }]>;
  launchFeeUpdates: Array<[string, Omit<DecodedLaunchFeeEvent, "launchFeeOKB" | "blockNumber"> & {
    launchFeeOKB: string;
    blockNumber: string;
  }]>;
  dividendEvents: Array<[string, Omit<DecodedDividendEvent, "amount" | "blockNumber"> & {
    amount: string;
    blockNumber: string;
  }]>;
  swapRollups?: Array<Omit<SwapRollup, "quoteVolume"> & { quoteVolume: string }>;
  savedAtMs: number;
};

export function serializeCheckpoint(cp: MetricsCheckpoint): string {
  const payload: SerializedCheckpoint = {
    version: 1,
    scopeKey: cp.scopeKey,
    oldestScanned: cp.oldestScanned.toString(),
    newestScanned: cp.newestScanned.toString(),
    completeHistory: cp.completeHistory,
    feeRouted: cp.feeRouted.map(([k, ev]) => [
      k,
      {
        ...ev,
        totalFee: ev.totalFee.toString(),
        creatorShare: ev.creatorShare.toString(),
        treasuryShare: ev.treasuryShare.toString(),
        buybackShare: ev.buybackShare.toString(),
        blockNumber: ev.blockNumber.toString(),
      },
    ]),
    swaps: cp.swaps.map(([k, ev]) => [
      k,
      {
        ...ev,
        quoteVolume: ev.quoteVolume.toString(),
        blockNumber: ev.blockNumber.toString(),
      },
    ]),
    buybacks: cp.buybacks.map(([k, ev]) => [
      k,
      {
        ...ev,
        spent: ev.spent.toString(),
        okbEquivalent: ev.okbEquivalent.toString(),
        tokensBurned: ev.tokensBurned.toString(),
        blockNumber: ev.blockNumber.toString(),
      },
    ]),
    launchFeeUpdates: cp.launchFeeUpdates.map(([k, ev]) => [
      k,
      {
        ...ev,
        launchFeeOKB: ev.launchFeeOKB.toString(),
        blockNumber: ev.blockNumber.toString(),
      },
    ]),
    dividendEvents: cp.dividendEvents.map(([k, ev]) => [
      k,
      {
        ...ev,
        amount: ev.amount.toString(),
        blockNumber: ev.blockNumber.toString(),
      },
    ]),
    swapRollups: (cp.swapRollups ?? []).map((r) => ({ ...r, quoteVolume: r.quoteVolume.toString() })),
    savedAtMs: cp.savedAtMs,
  };
  return JSON.stringify(payload);
}

/**
 * The published file: the current contracts' history, with the history of earlier contracts in `others`.
 * A reader that knows nothing about `others` still finds the current one.
 */
export function serializeCheckpoints(checkpoints: readonly MetricsCheckpoint[]): string {
  const [first, ...others] = checkpoints.map(serializeCheckpoint);
  if (!first) throw new Error("No checkpoint to write");
  return others.length === 0 ? first : `${first.slice(0, -1)},"others":[${others.join(",")}]}`;
}

/** The checkpoint for one set of contracts, wherever it is in the file. */
export function deserializeCheckpoint(raw: string, expectedScopeKey: string): MetricsCheckpoint | null {
  try {
    const file = JSON.parse(raw) as (Partial<SerializedCheckpoint> & { others?: unknown }) | null;
    const rows = [file, ...(Array.isArray(file?.others) ? (file.others as (Partial<SerializedCheckpoint> | null)[]) : [])];
    const parsed = rows.find((row) => row?.version === 1 && row.scopeKey === expectedScopeKey);
    if (!parsed?.scopeKey) return null;
    if (typeof parsed.oldestScanned !== "string" || typeof parsed.newestScanned !== "string") return null;
    return {
      version: 1,
      scopeKey: parsed.scopeKey,
      oldestScanned: BigInt(parsed.oldestScanned),
      newestScanned: BigInt(parsed.newestScanned),
      completeHistory: Boolean(parsed.completeHistory),
      feeRouted: (parsed.feeRouted ?? []).map(([k, ev]) => [
        k,
        {
          ...ev,
          totalFee: BigInt(ev.totalFee),
          creatorShare: BigInt(ev.creatorShare),
          treasuryShare: BigInt(ev.treasuryShare),
          buybackShare: BigInt(ev.buybackShare),
          blockNumber: BigInt(ev.blockNumber),
        },
      ]),
      swaps: (parsed.swaps ?? []).map(([k, ev]) => [
        k,
        {
          ...ev,
          quoteVolume: BigInt(ev.quoteVolume),
          blockNumber: BigInt(ev.blockNumber),
        },
      ]),
      buybacks: (parsed.buybacks ?? []).map(([k, ev]) => [
        k,
        {
          ...ev,
          spent: BigInt(ev.spent),
          okbEquivalent: BigInt(ev.okbEquivalent),
          tokensBurned: BigInt(ev.tokensBurned),
          blockNumber: BigInt(ev.blockNumber),
        },
      ]),
      launchFeeUpdates: (parsed.launchFeeUpdates ?? []).map(([k, ev]) => [
        k,
        {
          ...ev,
          launchFeeOKB: BigInt(ev.launchFeeOKB),
          blockNumber: BigInt(ev.blockNumber),
        },
      ]),
      dividendEvents: (parsed.dividendEvents ?? []).map(([k, ev]) => [
        k,
        {
          ...ev,
          amount: BigInt(ev.amount),
          blockNumber: BigInt(ev.blockNumber),
        },
      ]),
      swapRollups: (parsed.swapRollups ?? [])
        .filter((r) => r && typeof r.date === "string" && typeof r.token === "string" && typeof r.quote === "string")
        .map((r) => ({
          date: r.date,
          token: r.token,
          quote: r.quote,
          quoteVolume: BigInt(r.quoteVolume),
          trades: Number(r.trades) || 0,
        })),
      savedAtMs: typeof parsed.savedAtMs === "number" ? parsed.savedAtMs : 0,
    };
  } catch {
    return null;
  }
}

function scopeHash(scopeKey: string): string {
  return createHash("sha256").update(scopeKey).digest("hex").slice(0, 16);
}

const KV_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export class UpstashMetricsCheckpointStore implements MetricsCheckpointStore {
  readonly kind: MetricsStorageKind = "kv";
  private readonly restUrl: string;
  private readonly restToken: string;

  constructor(restUrl: string, restToken: string) {
    this.restUrl = restUrl;
    this.restToken = restToken;
  }

  private keyFor(scopeKey: string): string {
    return `okpad:metrics:checkpoint:v1:${scopeHash(scopeKey)}`;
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
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) throw new Error(`Metrics KV request failed (${res.status})`);
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error(`Metrics KV error: ${body.error}`);
    return body.result;
  }

  async load(scopeKey: string): Promise<MetricsCheckpoint | null> {
    try {
      const raw = await this.command(["GET", this.keyFor(scopeKey)]);
      if (typeof raw !== "string" || !raw) return null;
      return deserializeCheckpoint(raw, scopeKey);
    } catch {
      return null;
    }
  }

  async save(checkpoint: MetricsCheckpoint): Promise<void> {
    try {
      const serialized = serializeCheckpoint(checkpoint);
      await this.command(["SET", this.keyFor(checkpoint.scopeKey), serialized, "EX", KV_TTL_SECONDS]);
    } catch {
      // Non-fatal: in-memory cache still holds current state
    }
  }
}

export class FileMetricsCheckpointStore implements MetricsCheckpointStore {
  readonly kind: MetricsStorageKind = "file";
  private readonly dirPath: string;

  constructor(dirPath: string) {
    this.dirPath = dirPath;
  }

  private filePath(scopeKey: string): string {
    return path.join(this.dirPath, `okpad-metrics-checkpoint-${scopeHash(scopeKey)}.json`);
  }

  async load(scopeKey: string): Promise<MetricsCheckpoint | null> {
    try {
      const raw = await fs.readFile(this.filePath(scopeKey), "utf8");
      return deserializeCheckpoint(raw, scopeKey);
    } catch {
      return null;
    }
  }

  async save(checkpoint: MetricsCheckpoint): Promise<void> {
    const target = this.filePath(checkpoint.scopeKey);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.mkdir(this.dirPath, { recursive: true });
      await fs.writeFile(tmp, serializeCheckpoint(checkpoint), "utf8");
      await fs.rename(tmp, target);
    } catch {
      await fs.unlink(tmp).catch(() => undefined);
    }
  }
}

export class MemoryMetricsCheckpointStore implements MetricsCheckpointStore {
  readonly kind: MetricsStorageKind = "memory";
  private readonly store = new Map<string, string>();

  async load(scopeKey: string): Promise<MetricsCheckpoint | null> {
    const raw = this.store.get(scopeKey);
    return raw ? deserializeCheckpoint(raw, scopeKey) : null;
  }

  async save(checkpoint: MetricsCheckpoint): Promise<void> {
    this.store.set(checkpoint.scopeKey, serializeCheckpoint(checkpoint));
  }
}

export type PublishedSnapshotStoreOptions = {
  url: string;
  /** Local file cache used to remember the last download and this instance's own progress. */
  fileCache?: FileMetricsCheckpointStore;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** Re-download the published snapshot at most this often per instance. */
  refreshMs?: number;
};

function rangeSpan(cp: MetricsCheckpoint): bigint {
  if (cp.oldestScanned > cp.newestScanned) return 0n;
  return cp.newestScanned - cp.oldestScanned + 1n;
}

/**
 * Durable history without a paid store: a scheduled GitHub Actions job writes a compact
 * checkpoint to the `metrics-data` branch of the public repo, and the API downloads it
 * (raw.githubusercontent.com) and tops it up with recent blocks.
 *
 * Load order: the published snapshot and the local file cache are both read; whichever
 * covers more blocks wins, and when both cover the same range the one scanned closer to
 * the head wins. Saves only go to the local file cache (serverless instances cannot write
 * to GitHub), which keeps warm instances fast between snapshot refreshes.
 */
export class PublishedSnapshotMetricsStore implements MetricsCheckpointStore {
  readonly kind: MetricsStorageKind = "snapshot";
  private readonly url: string;
  private readonly fileCache: FileMetricsCheckpointStore | null;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly refreshMs: number;
  /** Last good download by scope key. */
  private readonly downloaded = new Map<string, { checkpoint: MetricsCheckpoint; atMs: number }>();
  /** One file holds every scope, so loads at the same moment share its download. */
  private fetching: Promise<string | null> | null = null;

  constructor(options: PublishedSnapshotStoreOptions) {
    this.url = options.url;
    this.fileCache = options.fileCache ?? null;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 4_000;
    this.refreshMs = options.refreshMs ?? 5 * 60_000;
  }

  private readFile(now: number): Promise<string | null> {
    const sep = this.url.includes("?") ? "&" : "?";
    this.fetching ??= this.fetchFn(`${this.url}${sep}t=${Math.floor(now / this.refreshMs)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(this.timeoutMs),
    })
      .then((res) => (res.ok ? res.text() : null))
      .catch(() => null)
      .finally(() => {
        this.fetching = null;
      });
    return this.fetching;
  }

  private async download(scopeKey: string): Promise<MetricsCheckpoint | null> {
    const now = Date.now();
    const known = this.downloaded.get(scopeKey);
    if (known && now - known.atMs < this.refreshMs) return known.checkpoint;
    const raw = await this.readFile(now);
    const checkpoint = raw === null ? null : deserializeCheckpoint(raw, scopeKey);
    // Keep serving the last good download if a refresh fails.
    if (!checkpoint) return known?.checkpoint ?? null;
    this.downloaded.set(scopeKey, { checkpoint, atMs: now });
    return checkpoint;
  }

  async load(scopeKey: string): Promise<MetricsCheckpoint | null> {
    const [published, local] = await Promise.all([
      this.download(scopeKey),
      this.fileCache ? this.fileCache.load(scopeKey) : Promise.resolve(null),
    ]);
    if (!published) return local;
    if (!local) return published;
    const pubSpan = rangeSpan(published);
    const locSpan = rangeSpan(local);
    if (locSpan > pubSpan) return local;
    if (pubSpan > locSpan) return published;
    return local.newestScanned > published.newestScanned ? local : published;
  }

  async save(checkpoint: MetricsCheckpoint): Promise<void> {
    if (this.fileCache) await this.fileCache.save(checkpoint);
  }
}

export const DEFAULT_METRICS_SNAPSHOT_URL =
  "https://raw.githubusercontent.com/Okpadokx/okpad/metrics-data/metrics/mainnet.json";

let cachedStore: MetricsCheckpointStore | null = null;

export function getMetricsCheckpointStore(): MetricsCheckpointStore {
  if (cachedStore) return cachedStore;
  const kvUrl = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const kvToken = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (kvUrl && kvToken) {
    cachedStore = new UpstashMetricsCheckpointStore(kvUrl, kvToken);
    return cachedStore;
  }
  const customDir = (process.env.METRICS_CHECKPOINT_DIR || "").trim();
  const dir = customDir || path.join(os.tmpdir(), "okpad-metrics");
  const fileCache = new FileMetricsCheckpointStore(dir);
  const snapshotUrl = (process.env.METRICS_SNAPSHOT_URL ?? DEFAULT_METRICS_SNAPSHOT_URL).trim();
  if (snapshotUrl && snapshotUrl.toLowerCase() !== "off") {
    cachedStore = new PublishedSnapshotMetricsStore({ url: snapshotUrl, fileCache });
    return cachedStore;
  }
  cachedStore = fileCache;
  return cachedStore;
}

export function setMetricsCheckpointStoreForTest(store: MetricsCheckpointStore | null): void {
  cachedStore = store;
}
