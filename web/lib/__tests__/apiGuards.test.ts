import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import sharp from "sharp";
import { ArtworkError, MAX_GIF_FRAMES, maxStoredImages, MAX_STORED_IMAGES, processArtwork } from "../artwork.ts";
import { fetchImageContentHash, isBlockedIp, pinnedGet } from "../imageHash.ts";
import { clearOwnerHiddenCache, MemoryModerationStore, readOwnerHiddenTokens, setModerationStoreForTests, VercelBlobModerationStore } from "../moderation.ts";
import { isSameSiteRequest, readLimitedBody } from "../requestGuard.ts";
import { extractClientIp, rateLimitKeyForIp, validateRpcParams } from "../rpcGuard.ts";
import { completeSnapshot } from "../snapshotMerge.ts";
import { trimCache } from "../trimCache.ts";

const ADDR = "0x1111111111111111111111111111111111111111";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

test("a body without a declared length is stopped at the limit", async () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      controller.enqueue(new Uint8Array(1000));
    },
  });
  assert.deepEqual(await readLimitedBody({ headers: new Headers(), body }, 4096), { ok: false, status: 413 });
  assert.ok(sent < 10, "stopped early, read " + sent + " chunks");
  const small = new Request("https://okpad.family/", { method: "POST", body: "hello" });
  const read = await readLimitedBody(small, 4096);
  assert.equal(read.ok && new TextDecoder().decode(read.bytes), "hello");
});

test("requests started by other websites are refused", () => {
  const check = (h: Record<string, string>) => isSameSiteRequest(new Headers({ host: "okpad.family", ...h }));
  assert.equal(check({ origin: "https://okpad.family", "sec-fetch-site": "same-origin" }), true);
  assert.equal(check({}), true);
  assert.equal(check({ origin: "https://evil.example" }), false);
  assert.equal(check({ origin: "null" }), false);
  assert.equal(check({ "sec-fetch-site": "cross-site" }), false);
});

test("one IPv6 connection is one visitor", () => {
  assert.equal(rateLimitKeyForIp("2001:db8:1:2::1"), rateLimitKeyForIp("2001:0db8:0001:0002:ffff:1:2:3"));
  assert.notEqual(rateLimitKeyForIp("2001:db8:1:2::1"), rateLimitKeyForIp("2001:db8:1:3::1"));
  assert.equal(rateLimitKeyForIp("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(extractClientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })), "203.0.113.9");
});

test("the RPC proxy refuses expensive reads the site never makes", () => {
  const ok = (method: string, params: unknown) => validateRpcParams(method, params).ok;
  assert.equal(ok("eth_getLogs", [{ address: ADDR, fromBlock: "0x1", toBlock: "0x10" }]), true);
  assert.equal(ok("eth_getLogs", [{ address: [ADDR, ADDR], fromBlock: "0x1", toBlock: "0x10" }]), true);
  assert.equal(ok("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x10" }]), false);
  assert.equal(ok("eth_getLogs", [{ address: [], fromBlock: "0x1", toBlock: "0x10" }]), false);
  assert.equal(ok("eth_getLogs", [{ address: ADDR, fromBlock: "0x1", toBlock: "0x1000" }]), false);
  assert.equal(ok("eth_call", [{ to: ADDR, data: "0x" }, "latest"]), true);
  assert.equal(ok("eth_call", [{ data: "0x6000" }, "latest"]), false);
  assert.equal(ok("eth_call", [{ to: ADDR }, "latest", { [ADDR]: { code: "0x" } }]), false);
  assert.equal(ok("eth_getBlockByNumber", ["latest", false]), true);
  assert.equal(ok("eth_getBlockByNumber", ["latest", true]), false);
  assert.equal(ok("eth_feeHistory", ["0x4", "latest", []]), true);
  assert.equal(ok("eth_feeHistory", ["0x400", "latest", []]), false);
  assert.equal(ok("eth_blockNumber", undefined), true);
  assert.equal(ok("eth_blockNumber", { a: 1 }), false);
  assert.equal(ok("eth_getTransactionCount", [ADDR, "pending"]), true);
  assert.equal(ok("eth_getTransactionCount", ["not-an-address", "pending"]), false);
  assert.equal(ok("eth_getTransactionCount", [ADDR, "pending", {}]), false);
});

test("addresses that reach a private network by another spelling are blocked", () => {
  for (const ip of ["0:0:0:0:0:0:0:1", "::7f00:1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001::1", "2001:db8::1", "fec0::1", "198.18.0.1", "192.0.0.192", "255.255.255.255", "fe80::1%eth0", "nonsense"]) {
    assert.equal(isBlockedIp(ip), true, "should block " + ip);
  }
  for (const ip of ["1.1.1.1", "172.32.0.1", "2606:4700::1111", "2001:4860:4860::8888"]) assert.equal(isBlockedIp(ip), false, "should allow " + ip);
});

test("image downloads connect to the address that was checked", async () => {
  let used = "";
  await fetchImageContentHash("https://rebind.example/a.png", {
    skipCache: true,
    lookupFn: async () => [{ address: "93.184.216.34" }],
    fetchFn: async (_url, _init, address) => {
      used = address;
      return new Response(PNG);
    },
  });
  assert.equal(used, "93.184.216.34");

  // The real request must go to the given address without looking the name up.
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await assert.rejects(pinnedGet("https://name-that-does-not-exist.invalid:" + port + "/", { signal: AbortSignal.timeout(3_000) }, "127.0.0.1"));
  server.close();
  assert.equal(connections, 1);
});

test("a redirect to a private address, SVG and mislabelled files give no hash", async () => {
  const run = (fetchFn: (url: string) => Promise<Response>, address = "93.184.216.34") =>
    fetchImageContentHash("https://a.example/a.png", {
      skipCache: true,
      lookupFn: async (host) => [{ address: host === "inside.example" ? "10.0.0.5" : address }],
      fetchFn,
    });
  let calls = 0;
  const redirect = (to: string) => async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: to } });
  };
  assert.equal(await run(redirect("https://inside.example/")), null);
  assert.equal(await run(redirect("http://a.example/")), null);
  assert.equal(await run(redirect("https://169.254.169.254/")), null);
  assert.equal(calls, 3);
  assert.equal(await run(async () => new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { headers: { "content-type": "image/svg+xml" } })), null);
  assert.equal(await run(async () => new Response("<html></html>", { headers: { "content-type": "image/png" } })), null);
});

test("a server that never finishes is cut off by the time limit", async () => {
  const started = Date.now();
  const hash = await fetchImageContentHash("https://slow.example/a.png", {
    skipCache: true,
    lookupFn: async () => [{ address: "93.184.216.34" }],
    fetchFn: async () => new Response(new ReadableStream({ start: (c) => c.enqueue(PNG) })),
  });
  assert.equal(hash, null);
  assert.ok(Date.now() - started < 5_500);
});

test("GIFs with too many frames are refused", async () => {
  const frames = (count: number) =>
    sharp(Buffer.alloc(4 * 4 * count * 3, 7).map((_, i) => (i * 31 + Math.floor(i / 48) * 17) % 256), { raw: { width: 4, height: 4 * count, channels: 3, pageHeight: 4 } }).gif().toBuffer();
  const long = await frames(MAX_GIF_FRAMES + 20);
  await assert.rejects(processArtwork(long), (e: unknown) => e instanceof ArtworkError && e.status === 413);
  assert.equal((await processArtwork(await frames(5))).contentType, "image/gif");
});

test("a picture that decodes to a huge size is refused", async () => {
  const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(bomb.length < 1024 * 1024);
  await assert.rejects(processArtwork(bomb), (e: unknown) => e instanceof ArtworkError && e.status === 415);
});

test("the image cap can be set for another plan and ignores bad values", () => {
  for (const [value, expected] of [["5000", 5000], ["abc", MAX_STORED_IMAGES], ["-1", MAX_STORED_IMAGES]] as const) {
    process.env.ARTWORK_MAX_IMAGES = value;
    assert.equal(maxStoredImages(), expected);
  }
  delete process.env.ARTWORK_MAX_IMAGES;
});

type Snap = Parameters<typeof completeSnapshot>[0];
const snap = (addresses: string[], extra: Partial<Snap> = {}) =>
  ({ chainKey: "mainnet", deployed: true, blockNumber: "10", tokens: addresses.map((address) => ({ address, createdAt: address.slice(2) })), ...extra }) as unknown as Snap;

test("a failed chain read never empties or shortens the token list", () => {
  const good = snap(["0x1", "0x2", "0x3"]);
  assert.throws(() => completeSnapshot(snap([], { blockNumber: null }), null));
  assert.throws(() => completeSnapshot(snap([]), good));
  assert.deepEqual(completeSnapshot(snap(["0x1", "0x3", "0x4"]), good).tokens.map((t) => t.address), ["0x1", "0x2", "0x3", "0x4"]);
  const next = snap(["0x1", "0x2", "0x3"]);
  assert.equal(completeSnapshot(next, good), next);
  assert.equal(completeSnapshot(snap([]), null).tokens.length, 0);
  assert.equal(completeSnapshot(snap([], { deployed: false, blockNumber: null }), null).tokens.length, 0);
});

test("the hidden list is read through the given shared cache", async () => {
  const store = new MemoryModerationStore();
  store.listHidden = async () => assert.fail("storage must not be read directly");
  setModerationStoreForTests(store);
  clearOwnerHiddenCache();
  try {
    let reads = 0;
    const load = async () => {
      reads += 1;
      return [ADDR as `0x${string}`];
    };
    assert.deepEqual([...(await readOwnerHiddenTokens(load))], [ADDR]);
    await readOwnerHiddenTokens(load);
    assert.equal(reads, 1);
  } finally {
    setModerationStoreForTests(undefined);
    clearOwnerHiddenCache();
  }
});

test("a failed unhide is reported instead of looking like it worked", async () => {
  const store = new VercelBlobModerationStore("t", {
    del: async () => {
      throw new Error("timeout");
    },
  } as never);
  await assert.rejects(store.setHidden(ADDR, false));
});

test("market data caches stay bounded and drop expired entries first", () => {
  const cache = new Map([["old", { staleUntil: 9 }], ["a", { staleUntil: 99 }], ["expired", { staleUntil: 1 }], ["b", { staleUntil: 99 }]]);
  trimCache(cache, 5, 4);
  assert.deepEqual([...cache.keys()], ["old", "a", "b"]);
  trimCache(cache, 5, 3);
  assert.deepEqual([...cache.keys()], ["a", "b"]);
});
