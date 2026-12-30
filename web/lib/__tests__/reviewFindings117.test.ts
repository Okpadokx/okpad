import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatShareBps } from "../shareFormat.ts";
import { fetchImageContentHash } from "../imageHash.ts";
import { hashDirectoryArtwork, DIRECTORY_HASH_BUDGET_MS } from "../directoryHashes.ts";

// --- Finding 1: creator supply share is stored in basis points ---

function bps(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 1_000_000n) / total) / 100;
}

test("creator share: basis points are shown as percentages (1000 bps = 10.00%)", () => {
  const supply = 1_000_000_000n * 10n ** 18n;
  assert.equal(formatShareBps(bps(supply / 10n, supply)), "10.00%");
  assert.equal(formatShareBps(bps(supply / 100n, supply)), "1.00%");
  assert.equal(formatShareBps(1000), "10.00%");
  assert.equal(formatShareBps(0), "0.00%");
  assert.equal(formatShareBps(10_000), "100.00%");
});

test("creator share: the small-share threshold applies after converting to percent", () => {
  // 0.5 bps = 0.005%, below 0.01%. 1 bps = 0.01%, shown as 0.01%.
  assert.equal(formatShareBps(0.5), "<0.01%");
  assert.equal(formatShareBps(1), "0.01%");
  // 0.5% = 50 bps must not be treated as small.
  assert.equal(formatShareBps(50), "0.50%");
});

test("creator share: CreatorHoldings renders both shares through formatShareBps", () => {
  const src = readFileSync(new URL("../../components/CreatorHoldings.tsx", import.meta.url), "utf8");
  assert.match(src, /formatShareBps\(data\.launchBuyShareBps\)/);
  assert.match(src, /formatShareBps\(data\.currentShareBps\)/);
  assert.doesNotMatch(src, /bpsValue\.toFixed/);
});

// --- Finding 3: discarded image responses are cancelled and the request aborted ---

const lookupFn = async () => [{ address: "93.184.216.34" }];

function tracked(status: number, headers: Record<string, string>) {
  const st = { cancelled: false, aborted: false };
  const body = new ReadableStream<Uint8Array>({ cancel() { st.cancelled = true; } });
  const make = (signal?: AbortSignal | null) => {
    signal?.addEventListener("abort", () => { st.aborted = true; });
    return new Response(body, { status, headers });
  };
  return { st, make };
}

const rejected: [string, number, Record<string, string>][] = [
  ["oversized Content-Length", 200, { "content-type": "image/png", "content-length": String(3 * 1024 * 1024) }],
  ["redirect without Location", 302, {}],
  ["redirect to a blocked target", 302, { location: "https://127.0.0.1/x.png" }],
  ["redirect past the redirect limit", 302, { location: "https://cdn.example/again.png" }],
  ["non-OK 404", 404, { "content-type": "text/plain" }],
  ["non-OK 500", 500, {}],
];

for (const [name, status, headers] of rejected) {
  test(`image hash: ${name} cancels the body and aborts the request`, async () => {
    const t = tracked(status, headers);
    const started = Date.now();
    const hash = await fetchImageContentHash("https://cdn.example/a.png", {
      lookupFn,
      skipCache: true,
      fetchFn: async (_u, init) => t.make(init?.signal),
    });
    assert.equal(hash, null);
    assert.equal(t.st.cancelled, true, "discarded body must be cancelled");
    assert.equal(t.st.aborted, true, "request must be aborted on exit");
    assert.ok(Date.now() - started < 2_000, "released promptly, not after the 4 s timeout");
  });
}

test("image hash: a followed redirect cancels the redirect body", async () => {
  const first = tracked(302, { location: "https://cdn.example/real.png" });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  let calls = 0;
  const hash = await fetchImageContentHash("https://cdn.example/start.png", {
    lookupFn,
    skipCache: true,
    fetchFn: async (_u, init) => {
      calls++;
      if (calls === 1) return first.make(init?.signal);
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    },
  });
  assert.match(hash ?? "", /^sha256:/);
  assert.equal(first.st.cancelled, true, "redirect body must be cancelled before following");
});

test("image hash: a shortened timeout aborts a slow fetch early", async () => {
  const started = Date.now();
  const hash = await fetchImageContentHash("https://cdn.example/slow.png", {
    lookupFn,
    skipCache: true,
    timeoutMs: 300,
    fetchFn: (_u, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  assert.equal(hash, null);
  assert.ok(Date.now() - started < 1_500, "shortened timeout must apply");
});

// --- Finding 2: directory hashing has a total time budget ---

const meta = (i: number) => JSON.stringify({ description: "", image: `https://cdn.example/${i}.png`, twitter: "", telegram: "" });

test("directory hashing: slow artwork cannot hold the directory past the budget", async () => {
  const uris = Array.from({ length: 9 }, (_, i) => meta(i));
  const timeouts: number[] = [];
  const started = Date.now();
  // Every artwork fetch runs until its own timeout, like a server that never answers.
  const hashes = await hashDirectoryArtwork(uris, {
    hashFn: (_url, timeoutMs) => {
      timeouts.push(timeoutMs);
      return new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs));
    },
  });
  const elapsed = Date.now() - started;
  assert.equal(hashes.length, 9);
  assert.ok(hashes.every((h) => h === null));
  assert.ok(elapsed < DIRECTORY_HASH_BUDGET_MS + 1_000, `hashing took ${elapsed} ms, budget ${DIRECTORY_HASH_BUDGET_MS} ms`);
  assert.ok(elapsed < 9_000, "must finish before the 10 s client abort");
  assert.ok(timeouts.every((t) => t <= 4_000));
});

test("directory hashing: fast artwork keeps its hashes and order, missing images stay null", async () => {
  const uris = [meta(0), JSON.stringify({ description: "" }), meta(2), meta(3)];
  const hashes = await hashDirectoryArtwork(uris, {
    hashFn: async (url) => "sha256:" + url.split("/").pop(),
  });
  assert.deepEqual(hashes, ["sha256:0.png", null, "sha256:2.png", "sha256:3.png"]);
});

test("directory hashing: partial results are returned when the budget runs out", async () => {
  const uris = Array.from({ length: 8 }, (_, i) => meta(i));
  const hashes = await hashDirectoryArtwork(uris, {
    budgetMs: 500,
    concurrency: 2,
    hashFn: (url, timeoutMs) =>
      url.endsWith("/0.png") || url.endsWith("/1.png")
        ? Promise.resolve("sha256:" + url.split("/").pop())
        : new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  });
  assert.equal(hashes[0], "sha256:0.png");
  assert.equal(hashes[1], "sha256:1.png");
  assert.equal(hashes.length, 8);
});

test("directory route uses the budgeted hashing helper", () => {
  const src = readFileSync(new URL("../../app/api/token-directory/route.ts", import.meta.url), "utf8");
  assert.match(src, /hashDirectoryArtwork\(/);
});
