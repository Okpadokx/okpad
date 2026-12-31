import test from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildModerationMessage,
  buildReport,
  filterModeratedTokens,
  MemoryModerationStore,
  VercelBlobModerationStore,
  type BlobSdkLike,
  ModerationError,
  MODERATION_OWNER,
  verifyOwnerRequest,
} from "../moderation.ts";

// Deterministic test keys. Neither is the owner key.
const ownerLike = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const stranger = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
const TOKEN = "0x1111111111111111111111111111111111111111";

async function signed(account: typeof stranger, action: "hide" | "unhide" | "list", nonce: string, timestamp = Date.now()) {
  const message = buildModerationMessage({ action, tokenAddress: action === "list" ? "" : TOKEN, timestamp, nonce });
  const signature = await account.signMessage({ message });
  return { action, tokenAddress: action === "list" ? undefined : TOKEN, timestamp, nonce, signature };
}

test("owner address constant is the current owner wallet", () => {
  assert.equal(MODERATION_OWNER.toLowerCase(), "0x448311052223c8b090e9f5d0d5e33881f3ae97af");
});

test("a signature from any wallet other than the owner is rejected", async () => {
  const store = new MemoryModerationStore();
  await assert.rejects(verifyOwnerRequest(await signed(stranger, "hide", "nonce-stranger-1"), store), (e: ModerationError) => e.status === 403);
  await assert.rejects(verifyOwnerRequest(await signed(ownerLike, "hide", "nonce-other-001"), store), (e: ModerationError) => e.status === 403);
  assert.deepEqual(await store.listHidden(), []);
});

test("expired and replayed owner requests are rejected", async () => {
  const store = new MemoryModerationStore();
  const old = await signed(stranger, "hide", "nonce-expired-1", Date.now() - 10 * 60_000);
  await assert.rejects(verifyOwnerRequest(old, store));
  // Replay protection: a nonce can be claimed once.
  assert.equal(await store.consumeNonce("abc", 1000), true);
  assert.equal(await store.consumeNonce("abc", 1000), false);
});

test("tampering with the action invalidates the signature", async () => {
  const store = new MemoryModerationStore();
  const req = await signed(stranger, "unhide", "nonce-tamper-01");
  await assert.rejects(verifyOwnerRequest({ ...req, action: "hide" }, store), (e: ModerationError) => e.status === 403);
});

test("reports are validated and stored", async () => {
  const store = new MemoryModerationStore();
  const report = buildReport({ tokenAddress: TOKEN, reason: "scam", details: "  fake team \u202e" });
  assert.equal(report.details, "fake team");
  await store.addReport(report);
  assert.equal((await store.listReports(10)).length, 1);
  assert.throws(() => buildReport({ tokenAddress: TOKEN, reason: "nonsense" }), ModerationError);
  assert.throws(() => buildReport({ tokenAddress: "0x123", reason: "scam" }), ModerationError);
  await store.setHidden(TOKEN, true);
  assert.equal((await store.listHidden()).length, 1);
  await store.setHidden(TOKEN, false);
  assert.equal((await store.listHidden()).length, 0);
});

test("VercelBlobModerationStore stores reports, hidden tokens and nonces privately", async () => {
  const objects = new Map<string, string>();
  const accessSeen: string[] = [];
  const fakeSdk: BlobSdkLike = {
    async put(pathname, body, opts) {
      accessSeen.push(opts.access);
      if (!opts.allowOverwrite && objects.has(pathname)) {
        throw new Error("Blob already exists");
      }
      objects.set(pathname, body);
      return { url: "https://private.blob.local/" + pathname, pathname };
    },
    async get(pathname, opts) {
      accessSeen.push(opts.access);
      const val = objects.get(pathname);
      if (val === undefined) return null;
      return { stream: new Response(val).body! };
    },
    async list({ prefix = "", limit = 1000 }) {
      const blobs = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort()
        .slice(0, limit)
        .map((pathname) => ({ url: "https://private.blob.local/" + pathname, pathname }));
      return { blobs };
    },
    async del(pathOrList) {
      const paths = Array.isArray(pathOrList) ? pathOrList : [pathOrList];
      for (const p of paths) objects.delete(p);
    },
  };

  const store = new VercelBlobModerationStore("test-token", fakeSdk);
  const r1 = buildReport({ tokenAddress: TOKEN, reason: "scam", details: "older" }, 1000);
  const r2 = buildReport({ tokenAddress: TOKEN, reason: "impersonation", details: "newer" }, 2000);
  await store.addReport(r1);
  await store.addReport(r2);

  const reports = await store.listReports(10);
  assert.equal(reports.length, 2);
  assert.equal(reports[0]!.details, "newer");
  assert.equal(reports[1]!.details, "older");

  await store.setHidden(TOKEN, true);
  assert.deepEqual(await store.listHidden(), [TOKEN]);
  await store.setHidden(TOKEN, false);
  assert.deepEqual(await store.listHidden(), []);

  assert.equal(await store.consumeNonce("nonce-blob-1", 60_000), true);
  assert.equal(await store.consumeNonce("nonce-blob-1", 60_000), false);
  assert.ok(accessSeen.length > 0 && accessSeen.every((a) => a === "private"));
});

test("filterModeratedTokens hides owner-moderated tokens case-insensitively during fallback", () => {
  const rows = [
    { address: "0x1111111111111111111111111111111111111111", symbol: "A" },
    { address: "0x2222222222222222222222222222222222222222", symbol: "B" },
  ];
  const kept = filterModeratedTokens(rows, ["0x1111111111111111111111111111111111111111".toUpperCase()]);
  assert.deepEqual(kept.map((r) => r.symbol), ["B"]);
});
