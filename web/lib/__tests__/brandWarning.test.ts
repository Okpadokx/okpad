import test from "node:test";
import assert from "node:assert/strict";
import { okpadBrandWarning, usesOkpadName } from "../brandWarning.ts";

const OWN = "0x1111111111111111111111111111111111111111";

test("the OKPad name and lookalike spellings are found", () => {
  for (const name of [
    "OkPad", "OKPAD", "$OKPAD", "@okpad", "OK Pad", "O.K.Pad", "OK-PAD", "o k p a d", "0KPad", "OKP4D", "OKP@D", "OKPadd", "OOKPad", "OkPads",
    "\u041e\u041a\u0420\u0430d", "\u039f\u039a\u03a1\u0391D", "\uff2f\uff2b\uff30\uff21\uff24", "\u{1d40e}\u{1d40a}\u{1d40f}\u{1d400}\u{1d403}",
    "\u1d0f\u1d0b\u1d18\u1d00\u1d05", "OK\u200bPad", "O\u0301K\u0301P\u0301A\u0301D\u0301", "\u{1f17e}\ufe0f\u{1f1f0}\u{1f17f}\ufe0f\u{1f170}\ufe0f\u{1f1e9}",
    "OKPad Family", "okpadfamily", "OKPadMoon", "The Real OKPad", "theokpad", "OkPad V2", "Official OKPad Token", "OKPda",
  ]) {
    assert.equal(usesOkpadName(name), true, "should match " + JSON.stringify(name));
  }
});

test("other names are left alone", () => {
  for (const name of [
    "", "OKB", "OKX", "OKP", "iPad", "Launchpad", "Notepad", "BookPad", "Cookpad", "LOOKPAD", "BrookPaddle", "OK Paddle", "OKPaddle", "okpaddy",
    "OK Padre", "Okpay", "OkPal", "OkPaw", "Okapi", "Pad", "OK", "Kodpa", "OKB Pad", "Joke Pad", "Stock Pad", "OK Panda", "KPAD", "Opad", "\u6b27\u6613\u677f",
  ]) {
    assert.equal(usesOkpadName(name), false, "should not match " + JSON.stringify(name));
  }
});

test("the copy launched with OKPad's name, X link and website is labelled", () => {
  const warning = okpadBrandWarning({
    address: OWN,
    name: "OkPad",
    symbol: "OKP",
    metadataURI: JSON.stringify({ twitter: "https://x.com/okpadfamily", website: "https://okpad.family", image: "" }),
  });
  assert.equal(warning?.label, "Not an official OKPad token");
  assert.deepEqual(warning?.reasons, ["name", "website", "x"]);
  assert.match(warning!.detail, /it is not an official OKPad token\.$/);
});

test("links alone are enough, and lookalike links count", () => {
  const reasons = (links: Record<string, unknown>) =>
    okpadBrandWarning({ address: OWN, name: "Moon", symbol: "MOON", metadataURI: JSON.stringify(links) })?.reasons ?? [];
  assert.deepEqual(reasons({ website: "https://www.okpad.family/token/0x1" }), ["website"]);
  assert.deepEqual(reasons({ website: "https://okpad.fun" }), ["website"]);
  assert.deepEqual(reasons({ website: "https://okpad.family.evil.example" }), ["website"]);
  assert.deepEqual(reasons({ website: "https://\u043ekpad.family" }), ["website"]);
  assert.deepEqual(reasons({ twitter: "https://twitter.com/OKPadFamily/status/123" }), ["x"]);
  assert.deepEqual(reasons({ twitter: "https://x.com/okpad_xyz" }), ["x"]);
  assert.deepEqual(reasons({ telegram: "https://t.me/okpadchat" }), ["telegram"]);
  assert.deepEqual(reasons({ website: "https://cookpad.com", twitter: "https://x.com/cookpad", telegram: "https://t.me/moon" }), []);
  assert.deepEqual(reasons({ website: 5, twitter: null, telegram: {} }), []);
});

test("images hosted by OKPad, descriptions and broken metadata do not cause a label", () => {
  const image = JSON.stringify({ image: "https://okpad.family/i/abc123def456", description: "Launched on okpad.family" });
  assert.equal(okpadBrandWarning({ address: OWN, name: "Moon", symbol: "MOON", metadataURI: image }), null);
  assert.equal(okpadBrandWarning({ address: OWN, name: "Moon", symbol: "MOON", metadataURI: "ipfs://okpad" }), null);
  assert.equal(okpadBrandWarning({ address: OWN, name: "Moon", symbol: "MOON", metadataURI: "null" }), null);
});

test("only the official address is exempt, and an unset address exempts nobody", () => {
  const token = { address: OWN, name: "OKPad", symbol: "OKPAD", metadataURI: "" };
  assert.equal(okpadBrandWarning(token, [OWN.toUpperCase().replace("0X", "0x")]), null);
  const zero = "0x0000000000000000000000000000000000000000";
  assert.ok(okpadBrandWarning(token, [zero, null, undefined, ""]));
  assert.ok(okpadBrandWarning({ ...token, address: zero }, [zero]));
});
