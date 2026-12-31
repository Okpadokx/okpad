import { createHash } from "node:crypto";
import { BlobNotFoundError, del, get, head, put } from "@vercel/blob";
import sharp from "sharp";
import {
  TOKEN_IMAGE_MAX_BYTES,
  TOKEN_IMAGE_MISSING_TOKEN,
  isTokenImageBlobUrl,
  parseTokenImagePath,
  sniffTokenImageType,
  tokenImagePath,
  type TokenImageType,
} from "./tokenImage.ts";

/** Same pixel cap as artwork uploads. */
export const TOKEN_IMAGE_MAX_PIXELS = 40_000_000;
const STORED_MAX_SIDE = 512;
const STORED_MAX_BYTES = 300 * 1024;
const MAX_GIF_FRAMES = 300;
const PROCESS_SECONDS = 10;

/**
 * Public token images live in their own Blob store. The private moderation store
 * (BLOB_READ_WRITE_TOKEN) is never used here.
 *
 * TOKEN_IMAGE_UPLOAD turns the file picker on. It stays off unless that value is
 * 1, true or on. TOKEN_IMAGE_READ_WRITE_TOKEN must be a public Blob store token.
 */

export function tokenImageUploadsEnabled(): boolean {
  const value = (process.env.TOKEN_IMAGE_UPLOAD || "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

export function tokenImageBlobToken(): string | null {
  const token = process.env.TOKEN_IMAGE_READ_WRITE_TOKEN?.trim();
  return token ? token : null;
}

export function tokenImageConfigError(): string | null {
  if (!tokenImageBlobToken()) return TOKEN_IMAGE_MISSING_TOKEN;
  return null;
}

export function hashTokenImage(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type TokenImageHead = { url: string; size: number; contentType: string };
export type TokenImageBytes = { bytes: Uint8Array; contentType: string; url: string };

export type TokenImageStore = {
  head(pathname: string): Promise<TokenImageHead | null>;
  get(pathname: string): Promise<TokenImageBytes | null>;
  put(pathname: string, data: Uint8Array, contentType: string): Promise<{ url: string }>;
  del(pathname: string): Promise<void>;
};

let overrideStore: TokenImageStore | null | undefined;

/** Test hook. */
export function setTokenImageStoreForTests(store: TokenImageStore | null | undefined) {
  overrideStore = store;
}

export function memoryTokenImageStore(origin = "https://example.public.blob.vercel-storage.com"): TokenImageStore & { files: Map<string, { data: Uint8Array; contentType: string }> } {
  const files = new Map<string, { data: Uint8Array; contentType: string }>();
  const urlFor = (pathname: string) => origin.replace(/\/+$/, "") + "/" + pathname;
  return {
    files,
    async head(pathname) {
      const row = files.get(pathname);
      return row ? { url: urlFor(pathname), size: row.data.byteLength, contentType: row.contentType } : null;
    },
    async get(pathname) {
      const row = files.get(pathname);
      return row ? { bytes: row.data, contentType: row.contentType, url: urlFor(pathname) } : null;
    },
    async put(pathname, data, contentType) {
      if (files.has(pathname)) throw new Error("blob already exists");
      files.set(pathname, { data, contentType });
      return { url: urlFor(pathname) };
    },
    async del(pathname) {
      files.delete(pathname);
    },
  };
}

/** True for the Vercel Blob miss. Detected by class or constructor name, not by message text. error.name stays "Error". */
export function isMissingBlob(err: unknown): boolean {
  if (err instanceof BlobNotFoundError) return true;
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name?: unknown }).name ?? "") : "";
  const ctor = (err as { constructor?: { name?: string } }).constructor?.name;
  return name === "BlobNotFoundError" || ctor === "BlobNotFoundError";
}

function blobStore(token: string): TokenImageStore {
  return {
    async head(pathname) {
      try {
        const info = await head(pathname, { token });
        return { url: info.url, size: info.size, contentType: info.contentType || "application/octet-stream" };
      } catch (err) {
        if (isMissingBlob(err)) return null;
        throw err;
      }
    },
    async get(pathname) {
      const result = await get(pathname, { access: "public", token, useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      const bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
      return { bytes, contentType: result.blob.contentType || "application/octet-stream", url: result.blob.url };
    },
    async put(pathname, data, contentType) {
      const saved = await put(pathname, Buffer.from(data), {
        access: "public",
        token,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: false,
        cacheControlMaxAge: 60 * 60 * 24 * 30,
      });
      return { url: saved.url };
    },
    async del(pathname) {
      await del(pathname, { token });
    },
  };
}

export function getTokenImageStore(): TokenImageStore | null {
  if (overrideStore !== undefined) return overrideStore;
  const token = tokenImageBlobToken();
  return token ? blobStore(token) : null;
}

export class TokenImageError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Checks type, size and content hash of bytes that are about to be stored or have just been stored. */
export function inspectTokenImageBytes(bytes: Uint8Array, expectedPath?: string): { hash: string; type: TokenImageType; pathname: string } {
  if (bytes.byteLength === 0) throw new TokenImageError("Choose an image to upload.", 400);
  if (bytes.byteLength > TOKEN_IMAGE_MAX_BYTES) throw new TokenImageError("That file is over 4 MB. Use a smaller image.", 413);
  const type = sniffTokenImageType(bytes);
  if (!type) throw new TokenImageError("Use a PNG, JPG, WebP or GIF image.", 415);
  const hash = hashTokenImage(bytes);
  const pathname = tokenImagePath(hash, type);
  if (expectedPath && expectedPath !== pathname) throw new TokenImageError("That image couldn't be saved. Try again.", 400);
  return { hash, type, pathname };
}

/**
 * Decodes the upload, rejects pictures over 40 megapixels, and re-encodes them.
 * Animated GIFs stay GIF. Everything else becomes a small WebP.
 */
export async function processTokenImage(bytes: Uint8Array): Promise<{ data: Buffer; type: TokenImageType }> {
  inspectTokenImageBytes(bytes);
  const sniffed = sniffTokenImageType(bytes)!;
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(bytes, { limitInputPixels: TOKEN_IMAGE_MAX_PIXELS, animated: sniffed === "image/gif" }).metadata();
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/pixel/i.test(message)) throw new TokenImageError("That image is too large. Use a smaller picture.", 413);
    throw new TokenImageError("That image couldn't be read. Try a different file.", 415);
  }
  const expected = sniffed.split("/")[1];
  if (meta.format !== expected) throw new TokenImageError("That image couldn't be read. Try a different file.", 415);
  // Animated GIFs opened with animated:true already stack frames into height.
  // pageHeight is one frame, so count width * pageHeight * pages, not stacked height * pages.
  const pages = meta.pages ?? 1;
  const pageHeight = meta.pageHeight ?? meta.height ?? 0;
  const pixels = (meta.width ?? 0) * pageHeight * (meta.pageHeight != null ? pages : 1);
  if (pixels > TOKEN_IMAGE_MAX_PIXELS) throw new TokenImageError("That image is too large. Use a smaller picture.", 413);
  if ((meta.pages ?? 1) > MAX_GIF_FRAMES) throw new TokenImageError("That GIF has too many frames. Use a shorter GIF.", 413);

  try {
    if (sniffed === "image/gif" && (meta.pages ?? 1) > 1) {
      const data = await sharp(bytes, { limitInputPixels: TOKEN_IMAGE_MAX_PIXELS, animated: true })
        .resize(STORED_MAX_SIDE, STORED_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
        .gif()
        .timeout({ seconds: PROCESS_SECONDS })
        .toBuffer();
      if (data.length > TOKEN_IMAGE_MAX_BYTES) throw new TokenImageError("That GIF is too large. Use a smaller GIF.", 413);
      return { data, type: "image/gif" };
    }
    let quality = 82;
    let data = await encodeWebp(bytes, quality);
    while (data.length > STORED_MAX_BYTES && quality > 50) {
      quality -= 12;
      data = await encodeWebp(bytes, quality);
    }
    if (data.length > STORED_MAX_BYTES) throw new TokenImageError("That image couldn't be compressed enough. Try a simpler image.", 413);
    return { data, type: "image/webp" };
  } catch (err) {
    if (err instanceof TokenImageError) throw err;
    throw new TokenImageError("That image couldn't be read. Try a different file.", 415);
  }
}

async function encodeWebp(bytes: Uint8Array, quality: number): Promise<Buffer> {
  return sharp(bytes, { limitInputPixels: TOKEN_IMAGE_MAX_PIXELS })
    .rotate()
    .resize(STORED_MAX_SIDE, STORED_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .timeout({ seconds: PROCESS_SECONDS })
    .toBuffer();
}

/**
 * Reads a stored image, checks the bytes, and returns the public https URL.
 * A file that fails the check is removed so a bad upload cannot stay public.
 */
export async function verifyStoredTokenImage(store: TokenImageStore, pathname: string): Promise<{ url: string; hash: string; type: TokenImageType }> {
  const parsed = parseTokenImagePath(pathname);
  if (!parsed) throw new TokenImageError("That isn't a token image path.", 400);
  const stored = await store.get(pathname);
  if (!stored) throw new TokenImageError("The image couldn't be saved. Try again.", 502);
  try {
    const inspected = inspectTokenImageBytes(stored.bytes, pathname);
    if (stored.bytes.byteLength > TOKEN_IMAGE_MAX_BYTES) throw new TokenImageError("That file is over 4 MB. Use a smaller image.", 413);
    return { url: stored.url, hash: inspected.hash, type: inspected.type };
  } catch (err) {
    await store.del(pathname).catch(() => undefined);
    throw err;
  }
}

export async function verifyStoredTokenImageUrl(store: TokenImageStore, rawUrl: string): Promise<{ url: string; hash: string; type: TokenImageType }> {
  if (!isTokenImageBlobUrl(rawUrl)) throw new TokenImageError("That isn't a token image URL.", 400);
  const pathname = new URL(rawUrl).pathname.replace(/^\/+/, "");
  return verifyStoredTokenImage(store, pathname);
}

/** Stores bytes at the content-hash path. The same image keeps the same URL and is never overwritten. */
export async function saveTokenImage(store: TokenImageStore, bytes: Uint8Array): Promise<{ url: string; hash: string; type: TokenImageType; existed: boolean }> {
  const processed = await processTokenImage(bytes);
  const inspected = inspectTokenImageBytes(processed.data);
  const existing = await store.head(inspected.pathname);
  if (existing) {
    const verified = await verifyStoredTokenImage(store, inspected.pathname);
    return { ...verified, existed: true };
  }
  try {
    const saved = await store.put(inspected.pathname, processed.data, inspected.type);
    return { url: saved.url, hash: inspected.hash, type: inspected.type, existed: false };
  } catch (err) {
    const raced = await store.head(inspected.pathname);
    if (raced) {
      const verified = await verifyStoredTokenImage(store, inspected.pathname);
      return { ...verified, existed: true };
    }
    throw err;
  }
}
