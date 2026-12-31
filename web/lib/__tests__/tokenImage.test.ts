import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test, { mock } from "node:test";
import { BlobNotFoundError } from "@vercel/blob";
import sharp from "sharp";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });
import { encodeMetadata } from "../metadata.ts";
import { validateLaunchForm, type LaunchFormInput } from "../formErrors.ts";
import { normalizeFetchableImageUrl } from "../imageHash.ts";
import {
  TOKEN_IMAGE_BURST_LIMIT,
  TOKEN_IMAGE_BURST_NAME,
  TOKEN_IMAGE_BURST_WINDOW_MS,
  TOKEN_IMAGE_MAX_BYTES,
  TOKEN_IMAGE_MISSING_TOKEN,
  isTokenImageBlobUrl,
  sniffTokenImageType,
  tokenImageFileProblem,
  tokenImagePath,
} from "../tokenImage.ts";
import { SharedRateLimiter } from "../sharedRateLimit.ts";
import {
  TokenImageError,
  hashTokenImage,
  inspectTokenImageBytes,
  isMissingBlob,
  memoryTokenImageStore,
  processTokenImage,
  saveTokenImage,
  setTokenImageStoreForTests,
  tokenImageBlobToken,
  tokenImageConfigError,
  tokenImageUploadsEnabled,
  verifyStoredTokenImageUrl,
} from "../tokenImageStore.ts";

async function sample(format: "png" | "jpeg" | "webp" | "gif", size = 64, shade = 120): Promise<Buffer> {
  return sharp({ create: { width: size, height: size, channels: 3, background: { r: shade, g: 180, b: 120 } } }).toFormat(format).toBuffer();
}

async function animatedGif(frames: number, size: number): Promise<Buffer> {
  const images: Buffer[] = [];
  for (let i = 0; i < frames; i++) {
    images.push(await sharp({ create: { width: size, height: size, channels: 3, background: { r: (i * 17) % 255, g: (i * 9) % 255, b: 80 } } }).png().toBuffer());
  }
  return sharp(images, { join: { animated: true } }).gif({ delay: Array(frames).fill(80), loop: 0 }).toBuffer();
}

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

function form(patch: Partial<LaunchFormInput> = {}): LaunchFormInput {
  return {
    name: "Moon Cat",
    symbol: "MCAT",
    image: "",
    description: "",
    twitter: "",
    telegram: "",
    website: "",
    feeRecipient: "",
    holderDividends: false,
    devBuy: "",
    quote: { kind: "okb", symbol: "OKB", decimals: 18 },
    ...patch,
  };
}

test("an accepted upload fills the image URL used by the launch", async () => {
  const store = memoryTokenImageStore();
  const png = await sample("png");
  const saved = await saveTokenImage(store, png);
  assert.match(saved.url, /^https:\/\/example\.public\.blob\.vercel-storage\.com\/token-images\/[a-f0-9]{64}\.webp$/);
  assert.equal(saved.type, "image/webp");
  assert.equal(tokenImagePath(saved.hash, "image/webp"), new URL(saved.url).pathname.slice(1));
  assert.equal(isTokenImageBlobUrl(saved.url), true);
  assert.equal(validateLaunchForm(form({ image: saved.url })).image, undefined);
  const encoded = JSON.parse(encodeMetadata({ description: "", image: saved.url, twitter: "", telegram: "", website: "" }));
  assert.equal(encoded.image, saved.url);
  assert.equal(normalizeFetchableImageUrl(saved.url)?.toString(), saved.url);
  const again = await saveTokenImage(store, png);
  assert.equal(again.url, saved.url);
  assert.equal(again.existed, true);
  assert.equal(store.files.size, 1);
});

test("a wrong type or oversize file is rejected", async () => {
  assert.equal(tokenImageFileProblem({ type: "application/pdf", size: 1200, name: "notes.pdf" }), "Use a PNG, JPG, WebP or GIF image.");
  assert.equal(tokenImageFileProblem({ type: "image/svg+xml", size: 1200, name: "icon.svg" }), "Use a PNG, JPG, WebP or GIF image.");
  assert.equal(tokenImageFileProblem({ type: "image/png", size: TOKEN_IMAGE_MAX_BYTES + 1, name: "big.png" }), "That file is over 4 MB. Use a smaller image.");
  assert.equal(tokenImageFileProblem({ type: "image/png", size: 1200, name: "ok.png" }), null);
  assert.equal(sniffTokenImageType(PNG), "image/png");
  assert.equal(sniffTokenImageType(JPEG), "image/jpeg");
  assert.equal(sniffTokenImageType(GIF), "image/gif");
  assert.equal(sniffTokenImageType(WEBP), "image/webp");
  assert.equal(sniffTokenImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);

  const store = memoryTokenImageStore();
  await assert.rejects(saveTokenImage(store, Buffer.from("not an image at all")), (err: unknown) => err instanceof TokenImageError && err.status === 415);
  await assert.rejects(saveTokenImage(store, new Uint8Array(TOKEN_IMAGE_MAX_BYTES + 1)), (err: unknown) => err instanceof TokenImageError && err.status === 413);
  assert.equal(store.files.size, 0);

  const path = tokenImagePath(hashTokenImage(PNG), "image/png");
  await store.put(path, Buffer.from("GIF89a but not a real gif!!"), "image/gif");
  await assert.rejects(verifyStoredTokenImageUrl(store, "https://example.public.blob.vercel-storage.com/" + path), (err: unknown) => err instanceof TokenImageError);
  assert.equal(store.files.size, 0, "a bad stored file is removed");
});

test("launching with no image still works", () => {
  assert.equal(validateLaunchForm(form({ image: "" })).image, undefined);
  const encoded = JSON.parse(encodeMetadata({ description: "Hello", image: "", twitter: "", telegram: "", website: "" }));
  assert.equal(encoded.image, "");
});

test("the file picker stays off unless TOKEN_IMAGE_UPLOAD is on, and never uses BLOB_READ_WRITE_TOKEN", () => {
  const uploadBefore = process.env.TOKEN_IMAGE_UPLOAD;
  const tokenBefore = process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
  const localBefore = process.env.TOKEN_IMAGE_LOCAL_DIR;
  const blobBefore = process.env.BLOB_READ_WRITE_TOKEN;
  try {
    delete process.env.TOKEN_IMAGE_UPLOAD;
    delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
    delete process.env.TOKEN_IMAGE_LOCAL_DIR;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_private_moderation";
    assert.equal(tokenImageUploadsEnabled(), false);
    assert.equal(tokenImageBlobToken(), null);
    assert.equal(tokenImageConfigError(), TOKEN_IMAGE_MISSING_TOKEN);
    process.env.TOKEN_IMAGE_LOCAL_DIR = "/tmp/okpad-token-images";
    assert.equal(tokenImageConfigError(), null, "a local directory is enough for a local run");
    delete process.env.TOKEN_IMAGE_LOCAL_DIR;
    process.env.TOKEN_IMAGE_UPLOAD = "on";
    assert.equal(tokenImageUploadsEnabled(), true);
    process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = "vercel_blob_rw_public_images";
    assert.equal(tokenImageBlobToken(), "vercel_blob_rw_public_images");
    assert.equal(tokenImageConfigError(), null);
  } finally {
    if (uploadBefore === undefined) delete process.env.TOKEN_IMAGE_UPLOAD;
    else process.env.TOKEN_IMAGE_UPLOAD = uploadBefore;
    if (tokenBefore === undefined) delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
    else process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = tokenBefore;
    if (localBefore === undefined) delete process.env.TOKEN_IMAGE_LOCAL_DIR;
    else process.env.TOKEN_IMAGE_LOCAL_DIR = localBefore;
    if (blobBefore === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = blobBefore;
  }
});

test("inspectTokenImageBytes refuses a path that does not match the file hash", () => {
  assert.throws(() => inspectTokenImageBytes(PNG, "token-images/" + "ab".repeat(32) + ".png"), (err: unknown) => err instanceof TokenImageError);
});

test("BlobNotFoundError is a miss even though its message does not say not found", async () => {
  const err = new BlobNotFoundError();
  assert.equal(err.name, "Error");
  assert.match(err.message, /The requested blob does not exist/);
  assert.equal(/not found/i.test(err.name + " " + err.message), false);
  assert.equal(isMissingBlob(err), true);
  assert.equal(isMissingBlob(new Error("network down")), false);
  assert.equal(isMissingBlob(new Error("The requested blob does not exist")), false);
  const named = new Error("other");
  named.name = "BlobNotFoundError";
  assert.equal(isMissingBlob(named), true);

  const store = memoryTokenImageStore();
  const head = store.head.bind(store);
  store.head = async (pathname) => {
    try {
      const found = await head(pathname);
      if (!found) throw new BlobNotFoundError();
      return found;
    } catch (err) {
      if (isMissingBlob(err)) return null;
      throw err;
    }
  };
  const saved = await saveTokenImage(store, await sample("png", 48, 40));
  assert.match(saved.url, /token-images\/[a-f0-9]{64}\.webp$/);
  assert.equal(store.files.size, 1);
});

test("a picture over the pixel cap is rejected and a normal picture is re-encoded", async () => {
  const huge = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#224466" } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(huge.length < TOKEN_IMAGE_MAX_BYTES);
  await assert.rejects(processTokenImage(huge), (err: unknown) => err instanceof TokenImageError && err.status === 413);
  const processed = await processTokenImage(await sample("jpeg", 80));
  assert.equal(processed.type, "image/webp");
  assert.equal((await sharp(processed.data).metadata()).format, "webp");
});

test("an animated GIF counts each frame once against the pixel cap", async () => {
  const gif = await animatedGif(20, 512);
  const meta = await sharp(gif, { animated: true }).metadata();
  assert.equal(meta.pages, 20);
  assert.equal(meta.pageHeight, 512);
  assert.equal(meta.height, 20 * 512);
  assert.ok((meta.width ?? 0) * (meta.height ?? 0) * (meta.pages ?? 1) > 40_000_000, "the old stacked-height multiply would reject this GIF");
  assert.ok((meta.width ?? 0) * (meta.pageHeight ?? 0) * (meta.pages ?? 1) < 40_000_000);
  const processed = await processTokenImage(gif);
  assert.equal(processed.type, "image/gif");
  assert.equal((await sharp(processed.data, { animated: true }).metadata()).pages, 20);

  const huge = await animatedGif(8, 2500);
  const hugeMeta = await sharp(huge, { animated: true }).metadata();
  assert.ok((hugeMeta.width ?? 0) * (hugeMeta.pageHeight ?? hugeMeta.height ?? 0) * (hugeMeta.pages ?? 1) > 40_000_000);
  await assert.rejects(processTokenImage(huge), (err: unknown) => err instanceof TokenImageError && err.status === 413);
});

test("the confirm route is gone", async () => {
  const gone = "../../app/api/token-images/confirm/route.ts";
  await assert.rejects(import(gone));
});

test("the upload routes report a missing Blob token and keep the picker off by default", async (t) => {
  const { GET, POST } = await import("../../app/api/token-images/route.ts");
  const { NextRequest } = await import("next/server.js");
  const uploadBefore = process.env.TOKEN_IMAGE_UPLOAD;
  const tokenBefore = process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
  t.after(() => {
    setTokenImageStoreForTests(undefined);
    if (uploadBefore === undefined) delete process.env.TOKEN_IMAGE_UPLOAD;
    else process.env.TOKEN_IMAGE_UPLOAD = uploadBefore;
    if (tokenBefore === undefined) delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
    else process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = tokenBefore;
  });

  delete process.env.TOKEN_IMAGE_UPLOAD;
  delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
  const off = await GET(new NextRequest("https://okpad.family/api/token-images"));
  assert.deepEqual(await off.json(), { picker: false });

  process.env.TOKEN_IMAGE_UPLOAD = "on";
  const missing = await GET(new NextRequest("https://okpad.family/api/token-images"));
  const missingBody = (await missing.json()) as { picker?: boolean; configured?: boolean; error?: string };
  assert.equal(missingBody.picker, true);
  assert.equal(missingBody.configured, false);
  assert.equal(missingBody.error, TOKEN_IMAGE_MISSING_TOKEN);

  const blocked = await POST(
    new NextRequest("https://okpad.family/api/token-images", {
      method: "POST",
      headers: { "content-type": "image/png", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin" },
      body: PNG,
    }),
  );
  assert.equal(blocked.status, 503);
  assert.equal(((await blocked.json()) as { error?: string }).error, TOKEN_IMAGE_MISSING_TOKEN);

  const store = memoryTokenImageStore();
  setTokenImageStoreForTests(store);
  process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = "vercel_blob_rw_public_images";
  const png = await sample("png");
  const uploaded = await POST(
    new NextRequest("https://okpad.family/api/token-images", {
      method: "POST",
      headers: { "content-type": "image/png", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin", "x-forwarded-for": "203.0.113.10" },
      body: png,
    }),
  );
  assert.equal(uploaded.status, 200);
  const uploadedBody = (await uploaded.json()) as { url?: string };
  assert.match(uploadedBody.url ?? "", /^https:\/\/example\.public\.blob\.vercel-storage\.com\/token-images\/[a-f0-9]{64}\.webp$/);
  assert.equal(store.files.size, 1);

  const rejected = await POST(
    new NextRequest("https://okpad.family/api/token-images", {
      method: "POST",
      headers: { "content-type": "image/png", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin", "x-forwarded-for": "203.0.113.11" },
      body: Buffer.from("%PDF-1.4 not an image"),
    }),
  );
  assert.equal(rejected.status, 415);
  assert.equal(store.files.size, 1, "a non-image is never stored");
});

test("one wallet can upload images for 100 launches when paced like a person", async (t) => {
  const { POST } = await import("../../app/api/token-images/route.ts");
  const { NextRequest } = await import("next/server.js");
  const uploadBefore = process.env.TOKEN_IMAGE_UPLOAD;
  const tokenBefore = process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
  const realNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
    setTokenImageStoreForTests(undefined);
    if (uploadBefore === undefined) delete process.env.TOKEN_IMAGE_UPLOAD;
    else process.env.TOKEN_IMAGE_UPLOAD = uploadBefore;
    if (tokenBefore === undefined) delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
    else process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = tokenBefore;
  });

  process.env.TOKEN_IMAGE_UPLOAD = "on";
  process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = "vercel_blob_rw_public_images";
  setTokenImageStoreForTests(memoryTokenImageStore());
  const wallet = "0x1111111111111111111111111111111111111111";
  for (let i = 0; i < 100; i++) {
    const image = await sample("png", 32, i + 1);
    const res = await POST(
      new NextRequest("https://okpad.family/api/token-images", {
        method: "POST",
        headers: {
          "content-type": "image/png",
          origin: "https://okpad.family",
          host: "okpad.family",
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": "203.0.113.80",
          "x-okpad-wallet": wallet,
        },
        body: image,
      }),
    );
    assert.equal(res.status, 200, "launch upload " + (i + 1));
    now += 4_000;
  }
});

test("a burst of uploads from one address is asked to slow down", async (t) => {
  const { POST } = await import("../../app/api/token-images/route.ts");
  const { NextRequest } = await import("next/server.js");
  const uploadBefore = process.env.TOKEN_IMAGE_UPLOAD;
  const tokenBefore = process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
  t.after(() => {
    setTokenImageStoreForTests(undefined);
    if (uploadBefore === undefined) delete process.env.TOKEN_IMAGE_UPLOAD;
    else process.env.TOKEN_IMAGE_UPLOAD = uploadBefore;
    if (tokenBefore === undefined) delete process.env.TOKEN_IMAGE_READ_WRITE_TOKEN;
    else process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = tokenBefore;
  });
  process.env.TOKEN_IMAGE_UPLOAD = "on";
  process.env.TOKEN_IMAGE_READ_WRITE_TOKEN = "vercel_blob_rw_public_images";
  setTokenImageStoreForTests(memoryTokenImageStore());
  const png = await sample("png", 24, 90);
  let last = new Response();
  for (let i = 0; i < 21; i++) {
    last = await POST(
      new NextRequest("https://okpad.family/api/token-images", {
        method: "POST",
        headers: {
          "content-type": "image/png",
          origin: "https://okpad.family",
          host: "okpad.family",
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": "203.0.113.81",
        },
        body: png,
      }),
    );
  }
  assert.equal(last.status, 429);
  assert.equal(((await last.json()) as { error?: string }).error, "Slow down, try again in a few seconds.");
});

test("the upload burst limit is shared across server instances", async () => {
  const route = readFileSync(new URL("../../app/api/token-images/route.ts", import.meta.url), "utf8");
  assert.match(route, /new SharedRateLimiter\(TOKEN_IMAGE_BURST_NAME, TOKEN_IMAGE_BURST_LIMIT, TOKEN_IMAGE_BURST_WINDOW_MS\)/);
  assert.doesNotMatch(route, /SlidingWindowIpRateLimiter/);

  const kv = { url: "https://kv.test", token: "t" };
  let count = 0;
  const fetchMock = mock.method(globalThis, "fetch", async () => Response.json({ result: (count += 1) }));
  try {
    const a = new SharedRateLimiter(TOKEN_IMAGE_BURST_NAME, TOKEN_IMAGE_BURST_LIMIT, TOKEN_IMAGE_BURST_WINDOW_MS, 10, () => kv);
    const b = new SharedRateLimiter(TOKEN_IMAGE_BURST_NAME, TOKEN_IMAGE_BURST_LIMIT, TOKEN_IMAGE_BURST_WINDOW_MS, 10, () => kv);
    for (let i = 0; i < TOKEN_IMAGE_BURST_LIMIT; i++) {
      const limiter = i % 2 === 0 ? a : b;
      assert.equal(await limiter.allow("203.0.113.90"), true, "upload " + (i + 1));
    }
    assert.equal(await a.allow("203.0.113.90"), false);
    assert.equal(await b.allow("203.0.113.90"), false);
  } finally {
    fetchMock.mock.restore();
  }
});
