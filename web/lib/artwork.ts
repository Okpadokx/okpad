import { createHash } from "node:crypto";
import sharp from "sharp";
import { get, head, list, put } from "@vercel/blob";

/**
 * Token image uploads. Images are re-encoded on the server (which also proves the bytes are a
 * real raster image and strips metadata), stored in a separate public Blob store, and served
 * back from this site at /i/<id> so the URL written on chain stays short.
 *
 * The store is read only through ARTWORK_READ_WRITE_TOKEN. The default BLOB_READ_WRITE_TOKEN
 * belongs to a different, private store and is never used here.
 */

export const ARTWORK_PREFIX = "art/";
export const MAX_UPLOAD_BYTES = 1024 * 1024; // request body cap, after client-side compression
export const MAX_INPUT_PIXELS = 40_000_000;
export const STORED_MAX_SIDE = 512;
export const STORED_MAX_BYTES = 300 * 1024;
/** Overall caps so uploads can never fill the free storage tier. */
/** Every upload is one of the 2,000 Blob "advanced operations" the Hobby plan includes each month. */
export const MAX_STORED_IMAGES = 1200;
export const MAX_STORED_BYTES = 600 * 1024 * 1024;
export const MAX_GIF_FRAMES = 300;
/** Decoding stops after this long, so one crafted file cannot keep the server busy. */
const PROCESS_SECONDS = 10;
export const ID_PATTERN = /^[a-z0-9]{12}$/;

export type ArtworkType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

export function artworkToken(): string | null {
  const token = process.env.ARTWORK_READ_WRITE_TOKEN?.trim();
  return token ? token : null;
}

/** Local testing only: store images on disk when no Blob token is configured. Off unless ARTWORK_LOCAL_DIR is set, which it never is on Vercel. */
export function artworkLocalDir(): string | null {
  const dir = process.env.ARTWORK_LOCAL_DIR?.trim();
  return dir ? dir : null;
}

export function artworkUploadsEnabled(): boolean {
  return artworkToken() !== null || artworkLocalDir() !== null;
}

let currentStore: { key: string; store: ArtworkStore } | null = null;

/** The same object for every request, because the usage count and the blocked list are remembered per store. */
export function getArtworkStore(): ArtworkStore | null {
  const token = artworkToken();
  const dir = artworkLocalDir();
  const key = token ? "blob:" + token : dir ? "dir:" + dir : null;
  if (!key) return null;
  if (currentStore?.key !== key) currentStore = { key, store: token ? blobArtworkStore(token) : fileArtworkStore(dir!) };
  return currentStore.store;
}

export function fileArtworkStore(dir: string): ArtworkStore {
  const fs = () => import("node:fs/promises");
  const path = () => import("node:path");
  async function names(): Promise<string[]> {
    const { readdir } = await fs();
    try {
      return (await readdir(dir)).filter((n) => /^[a-z0-9]{12}$/.test(n));
    } catch {
      return [];
    }
  }
  return {
    async exists(id) {
      return (await names()).includes(id);
    },
    async usage() {
      const { stat } = await fs();
      const { join } = await path();
      let bytes = 0;
      const all = await names();
      for (const n of all) bytes += (await stat(join(dir, n))).size;
      return { count: all.length, bytes };
    },
    async save(pathname, data, contentType) {
      const { mkdir, writeFile } = await fs();
      const { join } = await path();
      await mkdir(dir, { recursive: true });
      const name = pathname.startsWith(ARTWORK_PREFIX) ? pathname.slice(ARTWORK_PREFIX.length) : pathname.replace("/", "_");
      await writeFile(join(dir, name), data);
      if (pathname.startsWith(ARTWORK_PREFIX)) await writeFile(join(dir, name + ".type"), contentType);
    },
    async read(pathname) {
      const { readFile } = await fs();
      const { join } = await path();
      try {
        const name = pathname.startsWith(ARTWORK_PREFIX) ? pathname.slice(ARTWORK_PREFIX.length) : pathname.replace("/", "_");
        const data = await readFile(join(dir, name));
        let contentType = "application/json";
        if (pathname.startsWith(ARTWORK_PREFIX)) {
          try {
            contentType = (await readFile(join(dir, name + ".type"), "utf8")).trim() || "image/webp";
          } catch {
            contentType = "image/webp";
          }
        }
        return { stream: new Blob([new Uint8Array(data)]).stream(), contentType };
      } catch {
        return null;
      }
    },
    async readText(pathname) {
      const { readFile } = await fs();
      const { join } = await path();
      try {
        return await readFile(join(dir, pathname.replace("/", "_")), "utf8");
      } catch {
        return null;
      }
    },
  };
}

/** Detects the real image type from the leading bytes. SVG and anything else return null. */
export function sniffImageType(bytes: Uint8Array): ArtworkType | null {
  if (bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return "image/png";
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const ascii = (start: number, end: number) => String.fromCharCode(...b.slice(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  return null;
}

export class ArtworkError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type ProcessedArtwork = { id: string; data: Buffer; contentType: "image/webp" | "image/gif"; ext: "webp" | "gif" };

/**
 * Validates and normalizes an uploaded image. Animated GIFs are kept as GIF (resized) so they
 * still move; everything else becomes a 512px WebP.
 */
export async function processArtwork(bytes: Uint8Array): Promise<ProcessedArtwork> {
  if (processing >= MAX_PROCESSING) throw new ArtworkError("Image uploads are busy right now. Try again in a minute.", 503);
  processing += 1;
  try {
    return await processOne(bytes);
  } finally {
    processing -= 1;
  }
}

/** Decoding uses a full processor core, so only a few images are handled at once. */
const MAX_PROCESSING = 3;
let processing = 0;

async function processOne(bytes: Uint8Array): Promise<ProcessedArtwork> {
  if (bytes.length === 0) throw new ArtworkError("Choose an image to upload.", 400);
  if (bytes.length > MAX_UPLOAD_BYTES) throw new ArtworkError("That image is too large. Use an image under 1 MB.", 413);
  const sniffed = sniffImageType(bytes);
  if (!sniffed) throw new ArtworkError("That file isn't a PNG, JPG, WebP or GIF image.", 415);

  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: sniffed === "image/gif" }).metadata();
  } catch {
    throw new ArtworkError("That image couldn't be read. Try a different file.", 415);
  }
  const expected = sniffed.split("/")[1];
  if (meta.format !== expected) throw new ArtworkError("That image couldn't be read. Try a different file.", 415);

  if ((meta.pages ?? 1) > MAX_GIF_FRAMES) throw new ArtworkError("That GIF has too many frames. Use a shorter GIF.", 413);

  const animatedGif = sniffed === "image/gif" && (meta.pages ?? 1) > 1;
  try {
    if (animatedGif) {
      const data = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: true })
        .resize(STORED_MAX_SIDE, STORED_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
        .gif()
        .timeout({ seconds: PROCESS_SECONDS })
        .toBuffer();
      if (data.length > MAX_UPLOAD_BYTES) throw new ArtworkError("That GIF is too large. Use a smaller GIF.", 413);
      return finish(data, "image/gif", "gif");
    }
    let quality = 82;
    let data = await encodeWebp(bytes, quality);
    while (data.length > STORED_MAX_BYTES && quality > 50) {
      quality -= 12;
      data = await encodeWebp(bytes, quality);
    }
    if (data.length > STORED_MAX_BYTES) throw new ArtworkError("That image couldn't be compressed enough. Try a simpler image.", 413);
    return finish(data, "image/webp", "webp");
  } catch (err) {
    if (err instanceof ArtworkError) throw err;
    throw new ArtworkError("That image couldn't be read. Try a different file.", 415);
  }
}

async function encodeWebp(bytes: Uint8Array, quality: number): Promise<Buffer> {
  return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(STORED_MAX_SIDE, STORED_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .timeout({ seconds: PROCESS_SECONDS })
    .toBuffer();
}

function finish(data: Buffer, contentType: ProcessedArtwork["contentType"], ext: ProcessedArtwork["ext"]): ProcessedArtwork {
  const id = createHash("sha256").update(data).digest("hex").slice(0, 12);
  return { id, data, contentType, ext };
}

/** Images are stored at a fixed path without an extension, so a view needs a single get. */
export function artworkPath(id: string): string {
  return ARTWORK_PREFIX + id;
}

/** Blocked image ids live in one small JSON list in the artwork store: { "ids": ["..."] }. */
export const BLOCKED_LIST_PATH = "blocked/ids.json";
const BLOCKED_CACHE_MS = 10 * 60_000;
const USAGE_CACHE_MS = 6 * 60 * 60_000;

/** Short public URL stored in token metadata. */
export function artworkPublicUrl(id: string, origin = "https://okpad.family"): string {
  return origin.replace(/\/+$/, "") + "/i/" + id;
}

export type ArtworkStore = {
  exists(id: string): Promise<boolean>;
  usage(): Promise<{ count: number; bytes: number }>;
  save(pathname: string, data: Buffer, contentType: string): Promise<void>;
  read(pathname: string): Promise<{ stream: ReadableStream; contentType: string } | null>;
  readText(pathname: string): Promise<string | null>;
};

async function streamText(stream: ReadableStream): Promise<string> {
  return new Response(stream).text();
}

export function blobArtworkStore(token: string): ArtworkStore {
  async function read(pathname: string, useCache = true) {
    const result = await get(pathname, { access: "public", token, useCache });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    return { stream: result.stream, contentType: result.blob.contentType || "application/octet-stream" };
  }
  return {
    async exists(id) {
      try {
        await head(artworkPath(id), { token });
        return true;
      } catch (err) {
        if (err instanceof Error && /not found/i.test(err.name + " " + err.message)) return false;
        throw err;
      }
    },
    async usage() {
      let count = 0;
      let bytes = 0;
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: ARTWORK_PREFIX, limit: 1000, cursor, token });
        count += page.blobs.length;
        for (const blob of page.blobs) bytes += blob.size;
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return { count, bytes };
    },
    async save(pathname, data, contentType) {
      await put(pathname, data, {
        access: "public",
        token,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 60 * 60,
      });
    },
    read: (pathname) => read(pathname),
    async readText(pathname) {
      const result = await read(pathname, false);
      return result ? streamText(result.stream) : null;
    },
  };
}

export type StoreResult = { id: string; existed: boolean };

type UsageCache = { at: number; count: number; bytes: number };
const usageCaches = new WeakMap<ArtworkStore, UsageCache>();

/** Stores a processed image unless it is already stored, enforcing the overall caps. */
export async function storeArtwork(store: ArtworkStore, art: ProcessedArtwork, now = Date.now()): Promise<StoreResult> {
  if (await store.exists(art.id)) return { id: art.id, existed: true };
  let usage = usageCaches.get(store);
  if (!usage || now - usage.at > USAGE_CACHE_MS) {
    const fresh = await store.usage();
    usage = { at: now, count: fresh.count, bytes: fresh.bytes };
    usageCaches.set(store, usage);
  }
  if (usage.count >= maxStoredImages() || usage.bytes + art.data.length > MAX_STORED_BYTES) {
    throw new ArtworkError("Image uploads are full right now. Paste an image link instead.", 507);
  }
  await store.save(artworkPath(art.id), art.data, art.contentType);
  usage.count += 1;
  usage.bytes += art.data.length;
  return { id: art.id, existed: false };
}

/** ARTWORK_MAX_IMAGES raises or lowers the cap, for example after moving to the Pro plan. */
export function maxStoredImages(): number {
  const configured = Number(process.env.ARTWORK_MAX_IMAGES);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : MAX_STORED_IMAGES;
}

const blockedCaches = new WeakMap<ArtworkStore, { at: number; ids: Set<string> }>();

/** Ids listed in ARTWORK_BLOCKED_IDS (comma or space separated) or in blocked/ids.json in the store. */
export async function isArtworkBlocked(store: ArtworkStore, id: string, now = Date.now()): Promise<boolean> {
  const fromEnv = (process.env.ARTWORK_BLOCKED_IDS || "").split(/[\s,]+/).filter(Boolean);
  if (fromEnv.includes(id)) return true;
  let cached = blockedCaches.get(store);
  if (!cached || now - cached.at > BLOCKED_CACHE_MS) {
    let ids = new Set<string>();
    try {
      const text = await store.readText(BLOCKED_LIST_PATH);
      if (text) {
        const parsed = JSON.parse(text) as { ids?: unknown };
        if (Array.isArray(parsed.ids)) ids = new Set(parsed.ids.filter((v): v is string => typeof v === "string"));
      }
    } catch {
      // Keep the previous list if the store can't be read; otherwise treat as empty.
      ids = cached?.ids ?? ids;
    }
    cached = { at: now, ids };
    blockedCaches.set(store, cached);
  }
  return cached.ids.has(id);
}

/** Adds an image id to blocked/ids.json. New views stop within minutes; copies in the CDN last up to a day. */
export async function blockArtwork(store: ArtworkStore, id: string): Promise<void> {
  if (!ID_PATTERN.test(id)) throw new ArtworkError("That isn't an image id.", 400);
  const text = await store.readText(BLOCKED_LIST_PATH);
  let ids: string[] = [];
  try {
    const parsed = JSON.parse(text || "{}") as { ids?: unknown };
    if (Array.isArray(parsed.ids)) ids = parsed.ids.filter((v): v is string => typeof v === "string");
  } catch {
    // A damaged list is replaced.
  }
  const next = [...new Set([...ids, id])];
  await store.save(BLOCKED_LIST_PATH, Buffer.from(JSON.stringify({ ids: next })), "application/json");
  blockedCaches.set(store, { at: Date.now(), ids: new Set(next) });
}

export async function loadArtwork(store: ArtworkStore, id: string) {
  if (!ID_PATTERN.test(id)) return null;
  return store.read(artworkPath(id));
}

/**
 * Shared upload limits across all server instances, used only when a KV / Upstash Redis REST
 * store is configured (KV_REST_API_URL + KV_REST_API_TOKEN, or the UPSTASH_REDIS_REST_* names).
 * Without it, the in-memory per-instance limits apply and the overall store cap is the hard stop.
 */
export function sharedLimitConfig(): { url: string; token: string } | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  return url && token ? { url, token } : null;
}

async function pipeline(commands: (string | number)[][]): Promise<unknown[]> {
  const config = sharedLimitConfig();
  if (!config) return [];
  const res = await fetch(config.url.replace(/\/+$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.token, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
    signal: AbortSignal.timeout(1_500),
  });
  if (!res.ok) throw new Error("KV pipeline failed: " + res.status);
  const rows = (await res.json()) as { result?: unknown }[];
  return rows.map((row) => row.result);
}

export const SHARED_IP_DAILY_LIMIT = 20;
export const SHARED_GLOBAL_HOURLY_LIMIT = 120;

/** Returns false when the shared per-IP daily or global hourly limit is exceeded. Fails open on KV errors. */
export async function sharedUploadLimitAllows(ip: string, now = Date.now()): Promise<boolean> {
  if (!sharedLimitConfig()) return true;
  const day = Math.floor(now / 86_400_000);
  const hour = Math.floor(now / 3_600_000);
  const ipKey = "okpad:artwork:ip:" + ip + ":" + day;
  const globalKey = "okpad:artwork:all:" + hour;
  try {
    const [ipCount, , globalCount] = await pipeline([
      ["INCR", ipKey],
      ["EXPIRE", ipKey, 86_400],
      ["INCR", globalKey],
      ["EXPIRE", globalKey, 3_600],
    ]);
    return Number(ipCount) <= SHARED_IP_DAILY_LIMIT && Number(globalCount) <= SHARED_GLOBAL_HOURLY_LIMIT;
  } catch {
    return true;
  }
}
