import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });
import { encodeMetadata } from "../metadata.ts";
import { validateLaunchForm, type LaunchFormInput } from "../formErrors.ts";
import { normalizeFetchableImageUrl } from "../imageHash.ts";
import {
  TOKEN_IMAGE_MAX_BYTES,
  TOKEN_IMAGE_MISSING_TOKEN,
  isTokenImageBlobUrl,
  sniffTokenImageType,
  tokenImageFileProblem,
  tokenImagePath,
} from "../tokenImage.ts";
import {
  TokenImageError,
  hashTokenImage,
  inspectTokenImageBytes,
  memoryTokenImageStore,
  saveTokenImage,
  setTokenImageStoreForTests,
  tokenImageBlobToken,
  tokenImageConfigError,
  tokenImageUploadsEnabled,
  verifyStoredTokenImageUrl,
} from "../tokenImageStore.ts";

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
  const saved = await saveTokenImage(store, PNG);
  assert.match(saved.url, /^https:\/\/example\.public\.blob\.vercel-storage\.com\/token-images\/[a-f0-9]{64}\.png$/);
  assert.equal(saved.hash, hashTokenImage(PNG));
  assert.equal(tokenImagePath(saved.hash, "image/png"), new URL(saved.url).pathname.slice(1));
  assert.equal(isTokenImageBlobUrl(saved.url), true);
  assert.equal(validateLaunchForm(form({ image: saved.url })).image, undefined);
  const encoded = JSON.parse(encodeMetadata({ description: "", image: saved.url, twitter: "", telegram: "", website: "" }));
  assert.equal(encoded.image, saved.url);
  assert.equal(normalizeFetchableImageUrl(saved.url)?.toString(), saved.url);
  const again = await saveTokenImage(store, PNG);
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

test("the upload routes report a missing Blob token and keep the picker off by default", async (t) => {
  const { GET, POST } = await import("../../app/api/token-images/route.ts");
  const { POST: confirm } = await import("../../app/api/token-images/confirm/route.ts");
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
  const uploaded = await POST(
    new NextRequest("https://okpad.family/api/token-images", {
      method: "POST",
      headers: { "content-type": "image/png", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin", "x-forwarded-for": "203.0.113.10" },
      body: PNG,
    }),
  );
  assert.equal(uploaded.status, 200);
  const uploadedBody = (await uploaded.json()) as { url?: string };
  assert.match(uploadedBody.url ?? "", /^https:\/\/example\.public\.blob\.vercel-storage\.com\/token-images\/[a-f0-9]{64}\.png$/);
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

  const saved = { url: uploadedBody.url! };
  const confirmed = await confirm(
    new NextRequest("https://okpad.family/api/token-images/confirm", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://okpad.family", host: "okpad.family", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ url: saved.url }),
    }),
  );
  assert.equal(confirmed.status, 200);
  assert.equal(((await confirmed.json()) as { url?: string }).url, saved.url);

  const headers = {
    "content-type": "application/json",
    origin: "https://okpad.family",
    host: "okpad.family",
    "sec-fetch-site": "same-origin",
    "x-forwarded-for": "203.0.113.50",
  };
  let reads = 0;
  const originalGet = store.get.bind(store);
  store.get = async (pathname) => {
    reads += 1;
    return originalGet(pathname);
  };
  let last = confirmed;
  for (let i = 0; i < 31; i++) {
    last = await confirm(
      new NextRequest("https://okpad.family/api/token-images/confirm", {
        method: "POST",
        headers,
        body: JSON.stringify({ url: saved.url }),
      }),
    );
  }
  assert.equal(last.status, 429);
  const readsAfterLimit = reads;
  const blockedConfirm = await confirm(
    new NextRequest("https://okpad.family/api/token-images/confirm", {
      method: "POST",
      headers,
      body: JSON.stringify({ url: saved.url }),
    }),
  );
  assert.equal(blockedConfirm.status, 429);
  assert.equal(reads, readsAfterLimit, "a limited confirm does not read storage");
});
