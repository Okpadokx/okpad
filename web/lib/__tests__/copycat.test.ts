import test from "node:test";
import assert from "node:assert/strict";
import {
  HIDDEN_TEST_TOKEN_LABELS,
  OKPAD_BRAND,
  WELL_KNOWN_COINS,
  findCopycatMatches,
  normalizeImageRef,
  normalizeLabel,
  quoteAssetTargets,
  withinOneEdit,
} from "../copycat.ts";
import { FIXED_QUOTE_ASSETS } from "../quotes.ts";

const targets = [
  { kind: "okpad-token" as const, name: "Moon Cat", symbol: "MCAT", image: "ipfs://bafyMoonCat", address: "0x00000000000000000000000000000000000000a1" },
  ...HIDDEN_TEST_TOKEN_LABELS,
  ...quoteAssetTargets(FIXED_QUOTE_ASSETS),
  ...WELL_KNOWN_COINS,
  ...OKPAD_BRAND,
];

test("normalizeLabel folds case, spacing, punctuation, full-width, homoglyphs, leet and zero-width chars", () => {
  assert.equal(normalizeLabel("USDC"), normalizeLabel("u s.d-c"));
  assert.equal(normalizeLabel("USDC"), normalizeLabel("ＵＳＤＣ"));
  assert.equal(normalizeLabel("USDC"), normalizeLabel("USD\u0421")); // Cyrillic Es
  assert.equal(normalizeLabel("DOGE"), normalizeLabel("D0GE"));
  assert.equal(normalizeLabel("PEPE"), normalizeLabel("PE\u200bPE"));
  assert.equal(normalizeLabel("Bitcoin"), "bitcoin");
});

test("withinOneEdit accepts one change and rejects two", () => {
  assert.equal(withinOneEdit("mooncat", "moooncat"), true);
  assert.equal(withinOneEdit("mooncat", "moocnat"), true);
  assert.equal(withinOneEdit("mooncat", "moonca"), true);
  assert.equal(withinOneEdit("mooncat", "mxoncxt"), false);
});

test("flags a copied name and ticker of an existing OKPad token", () => {
  const m = findCopycatMatches({ name: "moon cat", symbol: "MCAT" }, targets);
  assert.ok(m.some((x) => x.field === "name" && x.target.includes("Moon Cat") && x.match === "same"));
  assert.ok(m.some((x) => x.field === "ticker" && x.target.includes("MCAT")));
});

test("flags a one-letter name change and an Official suffix", () => {
  assert.ok(findCopycatMatches({ name: "", symbol: "MOOMCAT" }, targets).some((x) => x.match === "similar"));
  assert.ok(findCopycatMatches({ name: "Moon Cat Official", symbol: "ZZZZ" }, targets).some((x) => x.field === "name"));
});

test("flags quote assets and well-known coins", () => {
  assert.ok(findCopycatMatches({ name: "Wrapped", symbol: "USDС" }, targets).some((x) => x.kind === "quote-asset"));
  assert.ok(findCopycatMatches({ name: "Bitcoin", symbol: "BTC" }, targets).some((x) => x.kind === "well-known"));
  assert.ok(findCopycatMatches({ name: "Tesla", symbol: "TSLA" }, targets).some((x) => x.kind === "quote-asset"));
  assert.ok(findCopycatMatches({ name: "OKPad", symbol: "OKP" }, targets).some((x) => x.kind === "okpad-brand"));
});

test("flags hidden test token names", () => {
  assert.ok(findCopycatMatches({ name: "V15 E2E DIV", symbol: "V15DIV" }, targets).some((x) => x.kind === "okpad-token"));
});

test("flags copied artwork across IPFS gateways", () => {
  assert.equal(normalizeImageRef("https://ipfs.io/ipfs/bafyMoonCat"), normalizeImageRef("ipfs://bafyMoonCat"));
  const m = findCopycatMatches({ name: "Other", symbol: "OTHR", image: "https://gateway.pinata.cloud/ipfs/bafyMoonCat" }, targets);
  assert.ok(m.some((x) => x.field === "image"));
});

test("a token does not match itself and unrelated tokens are not flagged", () => {
  assert.deepEqual(findCopycatMatches({ name: "Moon Cat", symbol: "MCAT", address: "0x00000000000000000000000000000000000000A1" }, targets), []);
  assert.deepEqual(findCopycatMatches({ name: "Sunny Meadow", symbol: "MEADOW" }, targets), []);
});

test("similar stablecoin tickers are not flagged as copies of each other, and duplicates are shown once", () => {
  const m = findCopycatMatches({ name: "USD\u0421", symbol: "BTC" }, targets);
  assert.ok(!m.some((x) => x.match === "similar"), JSON.stringify(m));
  const usdcName = m.filter((x) => x.field === "name");
  assert.equal(usdcName.length, 1);
});

test("flags re-uploaded artwork with a different URL when content hash matches", () => {
  const withHash = [
    {
      kind: "okpad-token" as const,
      name: "Moon Cat",
      symbol: "MCAT",
      image: "https://cdn-a.example/cat.png",
      imageHash: "sha256:deadbeef",
      address: "0x00000000000000000000000000000000000000a1",
    },
  ];
  const m = findCopycatMatches(
    { name: "Totally Different", symbol: "DIFF", image: "https://cdn-b.example/reupload.png", imageHash: "sha256:deadbeef" },
    withHash,
  );
  assert.ok(m.some((x) => x.field === "image" && x.match === "same" && x.target.includes("Moon Cat")));
});
