import assert from "node:assert/strict";
import test from "node:test";
import { containsLink } from "../comments.ts";
import { okpadBrandWarning, usesOkpadName } from "../brandWarning.ts";
import { isImpersonationToken, isOkpadLookalike, noteOfficialToken, setOfficialToken } from "../impersonation.ts";

const A = "0x1111111111111111111111111111111111111111";
const token = (over: object) => ({ address: A, name: "Moon", symbol: "MOON", metadataURI: "", ...over });

test("evasion attempts are hidden and labelled", () => {
  for (const name of [
    "OKPad Official", "0KPad", "OK Pad2", "OK Pads", "OKPadDex", "okpaddex", "okpaddividend", "SuperOKPad", "superokpad", "wOKPad", "1OKPad",
    "\u202edaPKO", "daPKO", "O\u200bK\u200dP\u2060A\ufeffD", "\u200fOKPad\u200e", "O\u3164K\u3164P\u3164A\u3164D", "OK\u2800Pad", "\u{1f197}Pad", "\u2b55KPad", "\u{1f534}KPad",
    "\u0966KPad", "\u06f0KPAD", "\u3007KPad", "\ua4f3\ua4d7\ua4d1\ua4ee\ua4d3", "QKPad", "OKPacl", "OK\u{1f525}Pad", "O_K_P_A_D", "OK|Pad", "OK\nPad", "okpad.family", "OKPad\u2122",
    "OKPa\u00d0", "\u041eK\u0420\u0410D", "OK\u{e0041}Pad", "OKpAd token by OKX",
  ]) {
    assert.equal(isOkpadLookalike(name), true, "hide " + JSON.stringify(name));
    assert.equal(isImpersonationToken(token({ symbol: name })), true, "ticker " + JSON.stringify(name));
    assert.ok(okpadBrandWarning(token({ name })), "warn " + JSON.stringify(name));
  }
});

test("honest names are neither hidden nor labelled", () => {
  for (const name of [
    "Cookpad", "BookPad", "LookPad", "Hookpad", "Rook Pad", "TikTokPad", "tiktokpad", "Tokpad", "Wokpad", "OK Paddle", "OK Paddy", "OK Padel", "OK Pad Thai", "OK Padre",
    "OK Padding", "Padlock", "OKB Pad", "Notepad", "KPad", "\u{1f535} Blue Pad", "OK Panda", "Okapi", "OKPay", "iPad", "Launchpad", "Kopi Pad", "OK", "PAD", "Stock Pad", "Smokpad",
    "Bangkok Pad Thai", "bangkokpad", "Grokpad", "Reebok Pads", "OK Pa Dude", "Ok Pa Dad", "Nokpad", "Bitcoin", "Doge", "Pepe", "OKB", "Oktopus", "Kodak Pad", "Pad Kra Pao",
    "Tokyo Pad", "Rocket Pad", "OKX", "Paddington", "Okapi Pals", "Broken Pad", "Spokane Paddlers", "Joker Pad", "\u0645\u0631\u062d\u0628\u0627", "\u732b\u5e01", "\u041a\u043e\u0442", "\u05e9\u05dc\u05d5\u05dd", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} Family",
  ]) {
    assert.equal(isOkpadLookalike(name), false, "hide " + JSON.stringify(name));
    assert.equal(usesOkpadName(name), false, "warn " + JSON.stringify(name));
  }
});

test("links through redirects, sign-in tricks, encoded names and subdomains are labelled", () => {
  const warn = (links: object) => okpadBrandWarning(token({ metadataURI: JSON.stringify(links) }))?.reasons;
  assert.deepEqual(warn({ website: "https://www.google.com/url?q=https%3A%2F%2Fokpad.family" }), ["website"]);
  assert.deepEqual(warn({ website: "https://okpad.family@evil.example/claim" }), ["website"]);
  assert.deepEqual(warn({ website: "https://okpad.family.claim.example" }), ["website"]);
  assert.deepEqual(warn({ website: "https://claim-okpad.example" }), ["website"]);
  assert.deepEqual(warn({ website: "https://xn--kpad-emc.family" }), ["website"]);
  assert.deepEqual(warn({ twitter: "https://x.com/intent/user?screen_name=okpadfamily" }), ["x"]);
  assert.equal(warn({ website: "https://cookpad.com/us", twitter: "https://x.com/cookpad" }), undefined);
  assert.equal(isImpersonationToken(token({ metadataURI: '{"twitter":"https://x.com/@okpadfamily"}' })), true);
  assert.equal(isImpersonationToken(token({ metadataURI: '{"twitter":"https://fxtwitter.com/okpadfamily"}' })), true);
});

test("a creator may link to the token's own page, but not to another page of okpad.family", () => {
  assert.equal(isImpersonationToken(token({ metadataURI: JSON.stringify({ website: "https://okpad.family/token/" + A }) })), false);
  assert.equal(isImpersonationToken(token({ metadataURI: JSON.stringify({ website: "https://okpad.family/token/0x" + "2".repeat(40) }) })), true);
});

test("the official token is recognised from the settings or from the chain, and a failed read does not forget it", () => {
  const official = token({ name: "OKPad", symbol: "OKPAD", metadataURI: '{"twitter":"https://x.com/okpadfamily","website":"https://okpad.family"}' });
  assert.equal(isImpersonationToken(official), true);
  noteOfficialToken(A.toUpperCase().replace("0X", "0x"));
  assert.equal(isImpersonationToken(official), false);
  noteOfficialToken("0x0000000000000000000000000000000000000000");
  assert.equal(isImpersonationToken(official), false);
  setOfficialToken("0x2222222222222222222222222222222222222222");
  assert.equal(isImpersonationToken(official), false, "both sources count");
  setOfficialToken("");
});

test("comments with links are refused, ordinary sentences are not", () => {
  for (const bad of ["go to okpad-claim.xyz", "https://a.b", "claim at okpad [dot] app/x", "ok\u200bpad.fun", "www.site", "javascript:alert(1)", "data:text/html,x", "tg://join", "t.me/x", "evil\u3002com", "\uff45vil.com"]) {
    assert.equal(containsLink(bad), true, bad);
  }
  for (const good of ["Here is the data: price is up", "my tg: @someone", "sold at 1.5. To me it looks good", "0.5 to 1.2 OKB", "Nice.", "U.S. market", "gm... fun", "50% up in 24h!", "what? me too", "v1.5 is live"]) {
    assert.equal(containsLink(good), false, good);
  }
});
