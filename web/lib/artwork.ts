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
export const MAX_STORED_IMAGES = 3000;
export const MAX_STORED_BYTES = 600 * 1024 * 1024;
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

export function getArtworkStore(): ArtworkStore | null {
  const token = artworkToken();
  if (token) return blobArtworkStore(token);
  const dir = artworkLocalDir();
  if (dir) return fileArtworkStore(dir);
  return null;
}

export function fileArtworkStore(dir: string): ArtworkStore {
  const fs = () => import("node:fs/promises");
  const path = () => import("node:path");
  async function names(): Promise<string[]> {
    const { readdir } = await fs();
    try {
      return (await readdir(dir)).filter((n) => /^[a-z0-9]{12}\.(webp|gif)$/.test(n));
    } catch {
      return [];
    }
  }
  return {
    async find(id) {
      const hit = (await names()).find((n) => n.startsWith(id + "."));
      return hit ? { pathname: hit } : null;
    },
    async usage() {
      const { stat } = await fs();
      const { join } = await path();
      let bytes = 0;
      const all = await names();
      for (const n of all) bytes += (await stat(join(dir, n))).size;
      return { count: all.length, bytes };
    },
    async save(pathname, data) {
      const { mkdir, writeFile } = await fs();
      const { join } = await path();
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, pathname.slice(ARTWORK_PREFIX.length)), data);
    },
    async read(pathname) {
      const { readFile } = await fs();
      const { join } = await path();
      try {
        const data = await readFile(join(dir, pathname));
        return {
          stream: new Blob([new Uint8Array(data)]).stream(),
          contentType: pathname.endsWith(".gif") ? "image/gif" : "image/webp",
        };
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

  const animatedGif = sniffed === "image/gif" && (meta.pages ?? 1) > 1;
  try {
    if (animatedGif) {
      const data = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: true })
        .resize(STORED_MAX_SIDE, STORED_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
        .gif()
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
    .toBuffer();
}

function finish(data: Buffer, contentType: ProcessedArtwork["contentType"], ext: ProcessedArtwork["ext"]): ProcessedArtwork {
  const id = createHash("sha256").update(data).digest("hex").slice(0, 12);
  return { id, data, contentType, ext };
}

export function artworkPath(id: string, ext: "webp" | "gif"): string {
  return ARTWORK_PREFIX + id + "." + ext;
}

/** Short public URL stored in token metadata. */
export function artworkPublicUrl(id: string, origin = "https://okpad.family"): string {
  return origin.replace(/\/+$/, "") + "/i/" + id;
}

export type ArtworkStore = {
  find(id: string): Promise<{ pathname: string } | null>;
  usage(): Promise<{ count: number; bytes: number }>;
  save(pathname: string, data: Buffer, contentType: string): Promise<void>;
  read(pathname: string): Promise<{ stream: ReadableStream; contentType: string } | null>;
};

export function blobArtworkStore(token: string): ArtworkStore {
  return {
    async find(id) {
      const result = await list({ prefix: ARTWORK_PREFIX + id + ".", limit: 5, token });
      const hit = result.blobs.find((blob) => /^art\/[a-z0-9]{12}\.(webp|gif)$/.test(blob.pathname));
      return hit ? { pathname: hit.pathname } : null;
    },
    async usage() {
      let count = 0;
      let bytes = 0;
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: ARTWORK_PREFIX, limit: 1000, cursor, token });
        for (const blob of page.blobs) {
          count += 1;
          bytes += blob.size;
        }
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
        cacheControlMaxAge: 60 * 60 * 24 * 365,
      });
    },
    async read(pathname) {
      const result = await get(pathname, { access: "public", token });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      return { stream: result.stream, contentType: result.blob.contentType || "application/octet-stream" };
    },
  };
}

export type StoreResult = { id: string; existed: boolean };

/** Stores a processed image unless it is already stored, enforcing the overall caps. */
export async function storeArtwork(store: ArtworkStore, art: ProcessedArtwork): Promise<StoreResult> {
  const existing = await store.find(art.id);
  if (existing) return { id: art.id, existed: true };
  const usage = await store.usage();
  if (usage.count >= MAX_STORED_IMAGES || usage.bytes + art.data.length > MAX_STORED_BYTES) {
    throw new ArtworkError("Image uploads are full right now. Paste an image link instead.", 507);
  }
  await store.save(artworkPath(art.id, art.ext), art.data, art.contentType);
  return { id: art.id, existed: false };
}

export async function loadArtwork(store: ArtworkStore, id: string) {
  if (!ID_PATTERN.test(id)) return null;
  const found = await store.find(id);
  if (!found) return null;
  return store.read(found.pathname);
}

// head is re-exported for tests that want to check a stored blob exists.
export { head as headArtworkBlob };
