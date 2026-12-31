import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  aggregateExploreTokens,
  defaultPublicTradeToken,
  isHiddenExploreToken,
  isHiddenFromPublicLists,
  publicLaunchSnapshot,
  publicPendingBuybackOkb,
  visibleExploreTape,
  visibleExploreTokens,
} from "../config.ts";
import {
  isImpersonationToken,
  isOkpadLookalike,
  linksOfficialWebsite,
  linksOfficialXAccount,
  normalizeBrandText,
  setOfficialToken,
} from "../impersonation.ts";

const OKP = "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000";
const OKP_META =
  '{"description":"launch & trade on x layer.","image":"https://example.com/i.png","twitter":"https://x.com/OKPadfamily","telegram":"","website":"https://okpad.family/"}';
const V12TEST = "0xe18e7d6b3f0b981dc5640f6171a7f51915199320";
const NORMAL = "0x1111111111111111111111111111111111111111";
const NORMAL2 = "0x2222222222222222222222222222222222222222";

const okp = { address: OKP, name: "OkPad", symbol: "OKP", metadataURI: OKP_META };
const real = { address: NORMAL, name: "Real Token", symbol: "REAL", metadataURI: '{"twitter":"https://x.com/realtoken","website":"https://real.example"}' };
const real2 = { address: NORMAL2, name: "Notepad", symbol: "PAD", metadataURI: "" };
const testToken = { address: V12TEST, name: "V12TEST", symbol: "V12TEST", metadataURI: "" };

test("the recorded OkPad (OKP) token is an impersonation token", () => {
  assert.equal(isImpersonationToken(okp), true);
  // Backstop by address, even if the row has no name or metadata.
  assert.equal(isImpersonationToken({ address: OKP.toLowerCase() }), true);
  assert.equal(isHiddenFromPublicLists(okp), true);
  assert.equal(isHiddenExploreToken(OKP), false, "impersonation is a separate category from verification tokens");
});

test("names and tickers that are OKPad or close lookalikes are matched", () => {
  for (const value of ["OKPad", "okpad", "Ok Pad", "OK-PAD", "$OKPAD", "OKPad Official", "Official OKPad", "0KPAD", "0KP4D", "OKP4D", "kopad", "okpadd", "Okkpad", "\u041ekpad", "\uff2f\uff2b\uff30\uff21\uff24"]) {
    assert.equal(isOkpadLookalike(value), true, value);
  }
  assert.equal(isImpersonationToken({ address: NORMAL, name: "Something", symbol: "okpad" }), true);
  assert.equal(normalizeBrandText("O k . P a d"), "okpad");
});

test("unrelated names and tickers are not matched", () => {
  for (const value of ["OKP", "Pad", "OKX", "OKB", "Notepad", "BlockPad", "RocketPad", "Padlock", "OKPay", "OKB Pad", "okapi", "OKEx", "Ok Pats", "iPad", "Pads", ""]) {
    assert.equal(isOkpadLookalike(value), false, value);
  }
  assert.equal(isImpersonationToken(real), false);
  assert.equal(isImpersonationToken(real2), false);
  assert.equal(isImpersonationToken(testToken), false);
  assert.equal(isImpersonationToken(null), false);
});

test("tokens using the official X account or okpad.family as their link are matched", () => {
  for (const link of ["https://x.com/okpadfamily", "https://x.com/OKPadfamily", "https://twitter.com/okpadfamily/status/1", "https://www.x.com/okpadfamily", "x.com/okpadfamily", "@okpadfamily", "okpadfamily"]) {
    assert.equal(linksOfficialXAccount(link), true, link);
  }
  for (const link of ["https://x.com/okpadfamily2", "https://x.com/someone", "https://example.com/okpadfamily", "", null]) {
    assert.equal(linksOfficialXAccount(link), false, String(link));
  }
  for (const link of ["https://okpad.family/", "https://okpad.family", "okpad.family", "https://www.okpad.family/docs", "https://docs.okpad.family"]) {
    assert.equal(linksOfficialWebsite(link), true, link);
  }
  for (const link of ["https://notokpad.family", "https://okpad.family.example.com", "https://example.com/okpad.family", ""]) {
    assert.equal(linksOfficialWebsite(link), false, link);
  }
  const other = "0x3333333333333333333333333333333333333333";
  assert.equal(isImpersonationToken({ address: other, name: "Moon", symbol: "MOON", metadataURI: '{"twitter":"https://x.com/okpadfamily"}' }), true);
  assert.equal(isImpersonationToken({ address: other, name: "Moon", symbol: "MOON", metadataURI: '{"website":"https://okpad.family"}' }), true);
  // A mention in the description alone is not a link.
  assert.equal(isImpersonationToken({ address: other, name: "Moon", symbol: "MOON", metadataURI: '{"description":"fan of okpad.family","website":"https://moon.example"}' }), false);
  assert.equal(isImpersonationToken({ address: other, name: "Moon", symbol: "MOON", metadataURI: "not json" }), false);
});

test("impersonation tokens are removed from public lists and tapes but verification-token rules are unchanged", () => {
  const rows = [real, okp, testToken, real2];
  assert.deepEqual(visibleExploreTokens(rows).map((t) => t.address), [NORMAL, NORMAL2]);
  assert.deepEqual(aggregateExploreTokens(rows).map((t) => t.address), [NORMAL, OKP, NORMAL2]);
  const tape = [{ token: OKP }, { token: NORMAL }, { token: V12TEST }];
  assert.deepEqual(visibleExploreTape(tape, rows).map((t) => t.token), [NORMAL]);
  // Without the token rows, the recorded impersonation address is still filtered.
  assert.deepEqual(visibleExploreTape(tape).map((t) => t.token), [NORMAL]);
  // A future impersonation token detected by the rule is filtered from the tape when rows are given.
  const future = { address: "0x4444444444444444444444444444444444444444", name: "OKPAD2", symbol: "OKP2", metadataURI: "" };
  assert.deepEqual(visibleExploreTape([{ token: future.address }, { token: NORMAL }], [future, real]).map((t) => t.token), [NORMAL]);
  assert.equal(defaultPublicTradeToken(rows, OKP)?.address, NORMAL);
  assert.equal(defaultPublicTradeToken([okp], null), null);
});

test("public snapshot drops impersonation tokens and verification tokens, and keeps real launches", () => {
  const fakeByName = { address: "0x3333333333333333333333333333333333333333", name: "OKPad Family", symbol: "OKP", metadataURI: '{"twitter":"https://x.com/okpadfamily","website":"https://okpad.family"}' };
  const snapshot = { tokens: [okp, fakeByName, testToken, real], feeRouter: { pendingBuybackOKB: "5" }, launchFee: "1" };
  const out = publicLaunchSnapshot(snapshot);
  assert.deepEqual(out.tokens.map((t) => t.address), [NORMAL]);
  assert.equal(out.tokens.some((t) => t.address === OKP || t.address === fakeByName.address), false);
  assert.deepEqual(out.feeRouter, snapshot.feeRouter);
  assert.equal(snapshot.tokens.length, 4, "input snapshot is not mutated");
  // Aggregates still count impersonation launches; only the public snapshot rows are dropped.
  assert.equal(publicPendingBuybackOkb(7n, [okp]), 7n);
  assert.equal(publicPendingBuybackOkb(7n, [testToken]), 0n);
});

test("token lookup still finds an impersonation row after the public snapshot drops it", () => {
  const src = readFileSync(new URL("../snapshotCache.ts", import.meta.url), "utf8");
  assert.match(src, /aggregateExploreTokens\(full\.tokens\)/);
  assert.match(src, /isImpersonationToken\(found\)/);
  assert.match(src, /token: impersonation \? null : found/);
});

test("the official token is listed, and a fake with the same name still is not", () => {
  const official = "0x1111111111111111111111111111111111111111";
  setOfficialToken(official);
  try {
    assert.equal(isImpersonationToken({ address: official.toUpperCase().replace("0X", "0x"), name: "OKPad", symbol: "OKPAD" }), false);
    assert.equal(isImpersonationToken({ address: "0x2222222222222222222222222222222222222222", name: "OKPad", symbol: "OKPAD" }), true);
    assert.equal(isImpersonationToken({ address: "0xa8bf4f24a2462eea648c24f2dd6c371585bb0000" }), true);
    setOfficialToken("0x0000000000000000000000000000000000000000");
    assert.equal(isImpersonationToken({ address: official, name: "OKPad" }), true);
  } finally {
    setOfficialToken(null);
  }
});
