import test from "node:test";
import assert from "node:assert/strict";
import { fetchImageContentHash, isBlockedHostname, isBlockedIp, normalizeFetchableImageUrl } from "../imageHash.ts";

const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

test("blocks private, loopback, link-local, metadata and IPv4-mapped IPv6 addresses", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.5.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
  ]) {
    assert.equal(isBlockedIp(ip), true, "should block " + ip);
  }
  assert.equal(isBlockedIp("93.184.216.34"), false);
  assert.equal(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946"), false);
});

test("normalizeFetchableImageUrl allows https/ipfs/ar and rejects http, file, localhost and metadata", () => {
  assert.equal(normalizeFetchableImageUrl("ipfs://bafyTest")?.toString(), "https://ipfs.io/ipfs/bafyTest");
  assert.equal(normalizeFetchableImageUrl("ar://tx123")?.toString(), "https://arweave.net/tx123");
  assert.equal(normalizeFetchableImageUrl("http://example.com/a.png"), null);
  assert.equal(normalizeFetchableImageUrl("file:///etc/passwd"), null);
  assert.equal(normalizeFetchableImageUrl("https://localhost/a.png"), null);
  assert.equal(normalizeFetchableImageUrl("https://169.254.169.254/latest/meta-data/"), null);
  assert.equal(normalizeFetchableImageUrl("https://user:pass@example.com/a.png"), null);
  assert.equal(isBlockedHostname("metadata.google.internal"), true);
});

test("fetchImageContentHash produces identical hashes for same PNG bytes at different URLs and blocks private DNS", async () => {
  const publicDns = async () => [{ address: "93.184.216.34" }];
  const pngFetch = async () =>
    new Response(TINY_PNG, { status: 200, headers: { "content-type": "image/png" } });

  const h1 = await fetchImageContentHash("https://cdn-a.example/logo.png", {
    lookupFn: publicDns,
    fetchFn: pngFetch,
    skipCache: true,
  });
  const h2 = await fetchImageContentHash("https://cdn-b.example/copy.png", {
    lookupFn: publicDns,
    fetchFn: pngFetch,
    skipCache: true,
  });
  assert.ok(h1 && h1.startsWith("sha256:"));
  assert.equal(h1, h2);

  // DNS rebinding to loopback must be blocked before fetch is called.
  let fetched = false;
  const blocked = await fetchImageContentHash("https://rebind.example/logo.png", {
    lookupFn: async () => [{ address: "127.0.0.1" }],
    fetchFn: async () => {
      fetched = true;
      return new Response(TINY_PNG, { status: 200, headers: { "content-type": "image/png" } });
    },
    skipCache: true,
  });
  assert.equal(blocked, null);
  assert.equal(fetched, false);

  // Non-image content is rejected.
  const notImg = await fetchImageContentHash("https://cdn-a.example/page.html", {
    lookupFn: publicDns,
    fetchFn: async () => new Response("<html>hi</html>", { status: 200, headers: { "content-type": "text/html" } }),
    skipCache: true,
  });
  assert.equal(notImg, null);
});
