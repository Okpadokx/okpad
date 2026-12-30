import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { buildModerationMessage, MemoryModerationStore, ModerationError, verifyOwnerRequest, type OwnerAction } from "../moderation.ts";
import { cleanNotice, MAX_NOTICE_LENGTH, mergeControls, nextSiteStatus, NO_CONTROL, parseEnvControl, parseSiteControl, pauseReason, siteControlDetail } from "../siteControl.ts";

// Published test keys, not the owner's.
const owner = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const stranger = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
const TOKEN = "0x1111111111111111111111111111111111111111";
const detail = siteControlDetail({ notice: "Maintenance", pauseLaunch: true, pauseBuy: true });

async function sign(who: typeof owner, over: { action?: OwnerAction; detail?: string; nonce?: string; timestamp?: number; tokenAddress?: string } = {}) {
  const p = { action: "site-control" as OwnerAction, tokenAddress: "", timestamp: Date.now(), nonce: "nonce-" + Math.random().toString(36).slice(2, 12) + "x", detail, ...over };
  return { ...p, signature: await who.signMessage({ message: buildModerationMessage(p) }) };
}
const verify = (req: Awaited<ReturnType<typeof sign>>, store = new MemoryModerationStore(), now = Date.now()) => verifyOwnerRequest(req, store, now, owner.address);
const refused = (status: number) => (e: unknown) => e instanceof ModerationError && e.status === status;

test("the switch accepts the owner once and refuses replays, forgeries, other wallets and old requests", async () => {
  const store = new MemoryModerationStore();
  const good = await sign(owner);
  assert.equal((await verify(good, store)).detail, detail);
  await assert.rejects(verify(good, store), refused(409), "replay");
  await assert.rejects(verify(await sign(stranger)), refused(403), "wrong wallet");
  await assert.rejects(verifyOwnerRequest(await sign(owner), store), refused(403), "the site itself only accepts the real owner");
  const fresh = await sign(owner);
  await assert.rejects(verify({ ...fresh, detail: siteControlDetail(NO_CONTROL) }), refused(403), "changed settings");
  await assert.rejects(verify({ ...fresh, action: "hide", tokenAddress: TOKEN }), refused(403), "changed action");
  await assert.rejects(verify({ ...fresh, nonce: "another-nonce-1" }), refused(403), "changed nonce");
  await assert.rejects(verify({ ...fresh, timestamp: fresh.timestamp + 1 }), refused(403), "changed time");
  await assert.rejects(verify({ ...fresh, signature: `0x${"00".repeat(65)}` as const }), refused(403), "empty signature");
  for (const shift of [-60 * 60_000, 60 * 60_000]) {
    await assert.rejects(verify(await sign(owner, { timestamp: Date.now() + shift })), (e: unknown) => e instanceof ModerationError, "outside the time window");
  }
});

test("a detail cannot add lines to the signed message, and refused requests use up no nonce", async () => {
  const store = new MemoryModerationStore();
  for (const bad of ["a\nNonce: x", "a\u2028b", "", "x".repeat(1_201)]) {
    await assert.rejects(verify(await sign(owner, { detail: bad }), store), refused(400), JSON.stringify(bad.slice(0, 12)));
  }
  await assert.rejects(verify(await sign(stranger), store), refused(403));
  assert.equal(store.nonces.size, 0);
});

test("the settings variable works as JSON, as one word and with typing mistakes", () => {
  const on = (raw: string) => {
    const c = parseEnvControl(raw);
    return c && [c.pauseLaunch, c.pauseBuy, c.notice];
  };
  assert.equal(parseEnvControl(""), null);
  assert.equal(parseEnvControl(undefined), null);
  assert.deepEqual(on("pause"), [true, true, ""]);
  assert.deepEqual(on(" PAUSED "), [true, true, ""]);
  assert.deepEqual(on("unpause"), [false, false, "unpause"]);
  assert.deepEqual(on("un-pause"), [false, false, "un-pause"]);
  assert.deepEqual(on('{"pauseLaunch":true}'), [true, false, ""]);
  assert.deepEqual(on('{"pauseBuy":"yes","notice":"Hi"}'), [false, true, "Hi"]);
  assert.deepEqual(on('{"pauseBuy":"false"}'), [false, false, ""]);
  assert.deepEqual(on('{"pause":true}'), [true, true, ""]);
  assert.deepEqual(on('{"pauseLaunch":true,}'), [true, true, ""], "broken JSON that mentions a pause pauses");
  assert.deepEqual(on("We are looking into slow prices."), [false, false, "We are looking into slow prices."]);
  assert.deepEqual(parseEnvControl('{"hide":["' + TOKEN + '"]}')?.hide, [TOKEN]);
  assert.deepEqual(parseEnvControl('{"hide":["' + TOKEN + '",]')?.hide, [TOKEN]);
});

test("a notice is one plain line of limited length", () => {
  assert.equal(cleanNotice("a\n\u202eb\u200b  c"), "a b c");
  assert.equal(Array.from(cleanNotice("\u{1f600}".repeat(900))).length, MAX_NOTICE_LENGTH);
  assert.equal(cleanNotice({}), "");
});

test("a failed answer never lifts a pause, and a real one does", () => {
  const paused = { ...NO_CONTROL, notice: "Paused", pauseBuy: true, updatedAt: 5 };
  assert.deepEqual(nextSiteStatus(paused, null), paused);
  assert.deepEqual(nextSiteStatus(paused, { ...NO_CONTROL, known: false }), paused);
  assert.deepEqual(nextSiteStatus(paused, { ...NO_CONTROL, known: true }), NO_CONTROL);
  assert.equal(nextSiteStatus(paused, { ...NO_CONTROL, pauseLaunch: true, known: false }).pauseLaunch, true);
  assert.equal(mergeControls(NO_CONTROL, paused).pauseBuy, true, "a pause in the settings also counts with storage");
  for (const bad of [null, [], "x", {}, { pauseLaunch: 1, pauseBuy: 0 }]) assert.equal(parseSiteControl(bad), null);
});

test("a pause stops launching and buying, never selling or claiming", () => {
  const all = { pauseLaunch: true, pauseBuy: true };
  assert.equal(pauseReason(all, "sell"), null);
  assert.equal(pauseReason(all, "claim"), null);
  assert.ok(pauseReason(all, "launch"));
  assert.ok(pauseReason(all, "buy"));
  assert.equal(pauseReason({ pauseLaunch: true, pauseBuy: false }, "buy"), null);
  assert.equal(pauseReason({ pauseLaunch: false, pauseBuy: true }, "launch"), null);
  assert.ok(pauseReason({ pauseLaunch: false, pauseBuy: true }, "launch", true), "a launch with a first buy is also a buy");
  assert.equal(pauseReason(NO_CONTROL, "buy"), null);
});
