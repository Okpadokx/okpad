import test from "node:test";
import assert from "node:assert/strict";
import { cleanDisplayText } from "../tokenText.ts";
import { parseMetadata, sanitizeLaunchText } from "../metadata.ts";
import { tokenToJson } from "../snapshotCodec.ts";

test("hidden and direction-changing characters are removed from names", () => {
  assert.equal(cleanDisplayText("US\u200bDC", 40), "USDC");
  assert.equal(cleanDisplayText("\u202eCDSU\u202c", 40), "CDSU");
  assert.equal(cleanDisplayText("\u2066OKB\u2069\u3164\u2800", 40), "OKB");
  assert.equal(cleanDisplayText("A\n\tB   C", 40), "A B C");
  assert.equal(cleanDisplayText("a" + "\u0301".repeat(30), 40).length, 4);
});

test("normal scripts and joined emoji are kept", () => {
  for (const text of ["\u6b27\u6613\u732b", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f\u200d\u{1f525}", "Caf\u00e9"]) {
    assert.equal(cleanDisplayText(text, 40), text);
  }
});

test("long text is cut between characters, never inside one", () => {
  assert.equal(cleanDisplayText("\u{1f600}".repeat(5), 3), "\u{1f600}\u{1f600}\u2026");
});

test("stored links with other schemes, sign-in parts or hidden characters are dropped", () => {
  const parse = (website: unknown) => parseMetadata(JSON.stringify({ website })).website;
  assert.equal(parse("https://example.com/a"), "https://example.com/a");
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "http://example.com", "https://okpad.family@evil.example/", "https://exa\u202emple.com", "https://", 5, {}, ["https://a.example"]]) {
    assert.equal(parse(bad), "", "should drop " + JSON.stringify(bad));
  }
  assert.equal(parseMetadata(JSON.stringify({ description: "safe\u202etxt" })).description, "safetxt");
  assert.equal(parseMetadata("[]").website, "");
  assert.equal(parseMetadata("null").website, "");
});

test("hidden characters cannot be typed into a launch or served in the snapshot", () => {
  assert.equal(sanitizeLaunchText("US\u200bDC", 32), "USDC");
  const row = { name: "US\u200bDC", symbol: "\u202eUSD", metadataURI: "" } as Record<string, unknown>;
  for (const key of ["createdAt", "positionId", "lpNftTokenId", "startingMcOkb", "startingMc", "totalSupply", "price", "marketCap", "volumeOkb", "liquidity"]) row[key] = 0n;
  const json = tokenToJson(row as never);
  assert.equal(json.name, "USDC");
  assert.equal(json.symbol, "USD");
});
