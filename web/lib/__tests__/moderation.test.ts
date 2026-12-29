import test from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildModerationMessage,
  buildReport,
  MemoryModerationStore,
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

test("owner address constant is the deployer wallet", () => {
  assert.equal(MODERATION_OWNER.toLowerCase(), "0xf9ca8656f11e9f867363fd42a737c6837244ba1a");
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
