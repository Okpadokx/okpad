import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { isFactoryToken } from "../knownToken.ts";
import { launchpadAbi } from "../abi.ts";
import { buildReport, MemoryModerationStore, VercelBlobModerationStore, type BlobSdkLike } from "../moderation.ts";
import {
  admitReport,
  blobReportName,
  MAX_REPORTS_PER_REPORTER,
  MAX_REPORTS_PER_TOKEN,
  parseBlobReportName,
  pickFairReports,
  REPORTER_WINDOW_MS,
} from "../reportPolicy.ts";
import { reporterKeyFor } from "../reporterKey.ts";
import { SharedRateLimiter } from "../sharedRateLimit.ts";

const addr = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
const FACTORY = addr(0xfac);
const key = (n: number) => n.toString(16).padStart(16, "0");

test("a token stops accepting reports at its cap and keeps the ones it has", async () => {
  const store = new MemoryModerationStore();
  for (let i = 0; i < MAX_REPORTS_PER_TOKEN; i += 1) {
    assert.equal(await store.addReport(buildReport({ tokenAddress: addr(1), reason: "scam", details: "r" + i }), key(i)), "saved");
  }
  assert.equal(await store.addReport(buildReport({ tokenAddress: addr(1), reason: "spam" }), key(999)), "token-full");
  assert.equal(await store.addReport(buildReport({ tokenAddress: addr(2), reason: "scam", details: "real" }), key(999)), "saved");
  const kept = await store.listReports(1000);
  assert.equal(kept.length, MAX_REPORTS_PER_TOKEN + 1);
  assert.ok(kept.some((r) => r.details === "r0"));
  // A flooded token cannot fill the first page of the review list.
  assert.ok((await store.listReports(2)).some((r) => r.details === "real"));
});

test("one reporter counts once per token and is capped per day", () => {
  const now = 1_800_000_000_000;
  const mine = Array.from({ length: MAX_REPORTS_PER_REPORTER }, (_, i) => ({ token: addr(i + 1), reporterKey: key(1), createdAt: now }));
  assert.equal(admitReport(mine, { token: addr(1).toUpperCase().replace("0X", "0x"), reporterKey: key(1), createdAt: now }), "duplicate");
  assert.equal(admitReport(mine, { token: addr(500), reporterKey: key(1), createdAt: now }), "reporter-full");
  assert.equal(admitReport(mine, { token: addr(500), reporterKey: key(2), createdAt: now }), "saved");
  assert.equal(admitReport(mine, { token: addr(500), reporterKey: key(1), createdAt: now + REPORTER_WINDOW_MS + 1 }), "saved");
});

test("pickFairReports takes the newest of each token before a second from any token", () => {
  const rows = ["a1", "a2", "a3", "b1"];
  assert.deepEqual(pickFairReports(rows, 3, (r) => r[0]!), ["a1", "b1", "a2"]);
  assert.deepEqual(pickFairReports([], 3, () => ""), []);
});

test("Blob file names carry what the caps need, and older names still list", async () => {
  const report = { id: "abc-1", tokenAddress: addr(7), createdAt: 1_800_000_000_123 };
  assert.deepEqual(parseBlobReportName(blobReportName(report, key(3))), { token: addr(7), reporterKey: key(3), createdAt: report.createdAt });
  assert.equal(parseBlobReportName(blobReportName(report, ""))?.reporterKey, "");
  assert.equal(parseBlobReportName("8200000000000-legacyid.json"), null);

  const files = new Map<string, string>([
    ["moderation/reports/8200000000000-legacyid.json", JSON.stringify(buildReport({ tokenAddress: addr(9), reason: "other" }, 5))],
  ]);
  const sdk: BlobSdkLike = {
    async put(pathname, body) {
      files.set(pathname, body);
      return { url: pathname, pathname };
    },
    async get(pathname) {
      const body = files.get(pathname);
      return body ? { stream: new Response(body).body! } : null;
    },
    // Two names per page, to prove that paging is followed.
    async list({ prefix = "", cursor }) {
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const at = Number(cursor ?? 0);
      const blobs = all.slice(at, at + 2).map((pathname) => ({ url: pathname, pathname }));
      return { blobs, hasMore: at + 2 < all.length, cursor: String(at + 2) };
    },
    async del() {},
  };
  const store = new VercelBlobModerationStore("t", sdk);
  for (let i = 1; i <= 4; i += 1) {
    assert.equal(await store.addReport(buildReport({ tokenAddress: addr(i), reason: "scam" }), key(1)), "saved");
  }
  assert.equal(await store.addReport(buildReport({ tokenAddress: addr(1), reason: "scam" }), key(1)), "duplicate");
  assert.equal((await store.listReports(100)).length, 5);
});

function clientThat(read: () => Promise<unknown>) {
  return { readContract: read } as unknown as Parameters<typeof isFactoryToken>[0];
}

test("only a factory's own answer decides whether a token exists", async () => {
  const revert = new BaseError("read failed", {
    cause: new ContractFunctionRevertedError({ abi: launchpadAbi, functionName: "getTokenInfo", message: "UnknownToken" }),
  });
  assert.equal(await isFactoryToken(clientThat(async () => { throw revert; }), addr(0xa1), [FACTORY]), false);
  assert.equal(await isFactoryToken(clientThat(async () => { throw new Error("socket hang up"); }), addr(0xa2), [FACTORY]), null);
  assert.equal(await isFactoryToken(clientThat(async () => ({ createdAt: 5n })), addr(0xa3), [FACTORY]), true);
  // Known once, known for good: no second read.
  assert.equal(await isFactoryToken(clientThat(async () => { throw new Error("offline"); }), addr(0xa3), [FACTORY]), true);
  assert.equal(await isFactoryToken(clientThat(async () => null), addr(0xa4), []), null);
});

test("the KV rate limit is shared between instances and falls back to the local one", async () => {
  const kv = { url: "https://kv.test", token: "t" };
  let count = 0;
  const fetchMock = mock.method(globalThis, "fetch", async () => Response.json({ result: (count += 1) }));
  try {
    const a = new SharedRateLimiter("t", 2, 1000, 10, () => kv);
    const b = new SharedRateLimiter("t", 2, 1000, 10, () => kv);
    assert.deepEqual([await a.allow("ip"), await b.allow("ip"), await b.allow("ip")], [true, true, false]);
    fetchMock.mock.mockImplementation(async () => { throw new Error("KV down"); });
    const c = new SharedRateLimiter("t", 1, 1000, 10, () => kv);
    assert.deepEqual([await c.allow("ip"), await c.allow("ip")], [true, false]);
  } finally {
    fetchMock.mock.restore();
  }
});

test("reporter keys are stable, salted and do not contain the address", () => {
  const env = { KV_REST_API_TOKEN: "one" };
  assert.match(reporterKeyFor("1.2.3.4", env), /^[0-9a-f]{16}$/);
  assert.equal(reporterKeyFor("1.2.3.4", env), reporterKeyFor("1.2.3.4", env));
  assert.notEqual(reporterKeyFor("1.2.3.4", env), reporterKeyFor("1.2.3.4", { KV_REST_API_TOKEN: "two" }));
});
