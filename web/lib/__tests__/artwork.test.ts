import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  ArtworkError,
  artworkPublicUrl,
  artworkUploadsEnabled,
  MAX_STORED_IMAGES,
  MAX_UPLOAD_BYTES,
  processArtwork,
  sniffImageType,
  storeArtwork,
  type ArtworkStore,
} from "../artwork.ts";

async function sample(format: "png" | "jpeg" | "webp" | "gif", size = 900): Promise<Buffer> {
  const img = sharp({ create: { width: size, height: size, channels: 3, background: { r: 20, g: 180, b: 120 } } });
  return img.toFormat(format).toBuffer();
}

test("sniffImageType accepts real raster images and rejects SVG and text", async () => {
  assert.equal(sniffImageType(await sample("png")), "image/png");
  assert.equal(sniffImageType(await sample("jpeg")), "image/jpeg");
  assert.equal(sniffImageType(await sample("webp")), "image/webp");
  assert.equal(sniffImageType(await sample("gif")), "image/gif");
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImageType(Buffer.from("hello world, not an image")), null);
});

test("uploads are re-encoded to a small WebP no larger than 512px, with a 12-char id", async () => {
  const art = await processArtwork(await sample("png", 1200));
  assert.equal(art.contentType, "image/webp");
  assert.match(art.id, /^[a-z0-9]{12}$/);
  const meta = await sharp(art.data).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const again = await processArtwork(await sample("png", 1200));
  assert.equal(again.id, art.id, "same image gets the same id");
});

test("SVG, fake images and oversized bodies are rejected", async () => {
  await assert.rejects(processArtwork(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')), (e: unknown) => e instanceof ArtworkError && e.status === 415);
  await assert.rejects(processArtwork(Buffer.from("GIF89a but not really a gif at all")), (e: unknown) => e instanceof ArtworkError && e.status === 415);
  await assert.rejects(processArtwork(new Uint8Array(MAX_UPLOAD_BYTES + 1)), (e: unknown) => e instanceof ArtworkError && e.status === 413);
});

test("stored URL is short", () => {
  const url = artworkPublicUrl("abc123def456");
  assert.equal(url, "https://okpad.family/i/abc123def456");
  assert.ok(url.length <= 40);
});

test("uploads are off unless ARTWORK_READ_WRITE_TOKEN is set, and never use BLOB_READ_WRITE_TOKEN", () => {
  const before = process.env.ARTWORK_READ_WRITE_TOKEN;
  const blobBefore = process.env.BLOB_READ_WRITE_TOKEN;
  try {
    delete process.env.ARTWORK_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_other_store";
    assert.equal(artworkUploadsEnabled(), false);
    process.env.ARTWORK_READ_WRITE_TOKEN = "vercel_blob_rw_artwork";
    assert.equal(artworkUploadsEnabled(), true);
  } finally {
    if (before === undefined) delete process.env.ARTWORK_READ_WRITE_TOKEN;
    else process.env.ARTWORK_READ_WRITE_TOKEN = before;
    if (blobBefore === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = blobBefore;
  }
});

function memoryStore(count = 0): ArtworkStore & { saved: string[] } {
  const files = new Map<string, Buffer>();
  const saved: string[] = [];
  return {
    saved,
    async exists(id) {
      return files.has("art/" + id);
    },
    async usage() {
      return { count: count + files.size, bytes: 0 };
    },
    async save(pathname, data) {
      files.set(pathname, data);
      saved.push(pathname);
    },
    async read(pathname) {
      const data = files.get(pathname);
      return data ? { stream: new Blob([new Uint8Array(data)]).stream(), contentType: "image/webp" } : null;
    },
    async readText(pathname) {
      const data = files.get(pathname);
      return data ? data.toString("utf8") : null;
    },
  };
}

test("identical images are stored once and the overall cap stops new uploads", async () => {
  const art = await processArtwork(await sample("jpeg", 300));
  const store = memoryStore();
  assert.deepEqual(await storeArtwork(store, art), { id: art.id, existed: false });
  assert.deepEqual(await storeArtwork(store, art), { id: art.id, existed: true });
  assert.equal(store.saved.length, 1);

  const full = memoryStore(MAX_STORED_IMAGES);
  await assert.rejects(storeArtwork(full, art), (e: unknown) => e instanceof ArtworkError && e.status === 507);
  assert.equal(full.saved.length, 0);
});

test("images are stored at a fixed path, and blocked ids are refused from the env list or the store list", async () => {
  const { artworkPath, isArtworkBlocked, loadArtwork, BLOCKED_LIST_PATH } = await import("../artwork.ts");
  assert.equal(artworkPath("abc123def456"), "art/abc123def456");
  const art = await processArtwork(await sample("png", 200));
  const store = memoryStore();
  await storeArtwork(store, art);
  assert.ok(await loadArtwork(store, art.id));
  assert.equal(await isArtworkBlocked(store, art.id), false);
  await store.save(BLOCKED_LIST_PATH, Buffer.from(JSON.stringify({ ids: [art.id] })), "application/json");
  assert.equal(await isArtworkBlocked(store, art.id, Date.now() + 700_000), true);
  process.env.ARTWORK_BLOCKED_IDS = "aaaaaaaaaaaa, bbbbbbbbbbbb";
  try {
    assert.equal(await isArtworkBlocked(memoryStore(), "bbbbbbbbbbbb"), true);
  } finally {
    delete process.env.ARTWORK_BLOCKED_IDS;
  }
});
