import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeMetadata,
  isTelegramLink,
  isXLink,
  parseMetadata,
  resolveImageUrl,
  sanitizeText,
  tryNormalizeTelegramLink,
  tryNormalizeWebsite,
  tryNormalizeXLink,
} from "../metadata.ts";
import { validateLaunchForm, type LaunchFormInput } from "../formErrors.ts";

function form(patch: Partial<LaunchFormInput> = {}): LaunchFormInput {
  return {
    name: "Moon Cat",
    symbol: "MCAT",
    image: "",
    description: "",
    twitter: "",
    telegram: "",
    website: "",
    feeRecipient: "",
    holderDividends: false,
    devBuy: "",
    quote: { kind: "okb", symbol: "OKB", decimals: 18 },
    ...patch,
  };
}

test("X links: profiles, posts, communities, with or without https, and @handle normalize to https://x.com", () => {
  const cases: Array<[string, string]> = [
    ["@okpad", "https://x.com/okpad"],
    ["okpad", "https://x.com/okpad"],
    ["x.com/okpad", "https://x.com/okpad"],
    ["https://x.com/okpad", "https://x.com/okpad"],
    ["https://www.x.com/okpad/", "https://x.com/okpad"],
    ["twitter.com/okpad", "https://x.com/okpad"],
    ["http://twitter.com/okpad", "https://x.com/okpad"],
    ["https://x.com/okpad/status/1870000000000000001?s=20", "https://x.com/okpad/status/1870000000000000001"],
    ["x.com/okpad/status/123/photo/1", "https://x.com/okpad/status/123"],
    ["https://x.com/i/communities/1493446837214187523", "https://x.com/i/communities/1493446837214187523"],
    ["", ""],
  ];
  for (const [input, expected] of cases) assert.equal(tryNormalizeXLink(input), expected, input);
});

test("X links: other domains and non-profile X pages are rejected", () => {
  for (const input of ["https://example.com/okpad", "example.com", "https://x.com.evil.com/okpad", "https://x.co/okpad", "javascript:alert(1)", "x.com/home", "https://x.com/okpad/likes", "https://t.me/okpad"]) {
    assert.equal(tryNormalizeXLink(input), null, input);
    assert.ok(validateLaunchForm(form({ twitter: input })).twitter, input);
  }
  assert.equal(validateLaunchForm(form({ twitter: "@okpad" })).twitter, undefined);
});

test("Telegram links: t.me and @handle normalize to https://t.me, other domains are rejected", () => {
  assert.equal(tryNormalizeTelegramLink("@okpad"), "https://t.me/okpad");
  assert.equal(tryNormalizeTelegramLink("t.me/okpad"), "https://t.me/okpad");
  assert.equal(tryNormalizeTelegramLink("https://t.me/okpad"), "https://t.me/okpad");
  assert.equal(tryNormalizeTelegramLink("t.me/okpad/42"), "https://t.me/okpad/42");
  assert.equal(tryNormalizeTelegramLink("https://t.me/+AbCdEf123"), "https://t.me/+AbCdEf123");
  for (const input of ["https://example.com/okpad", "telegram.me/okpad", "https://x.com/okpad", "t.me/share"]) {
    assert.equal(tryNormalizeTelegramLink(input), null, input);
  }
});

test("Website accepts a bare domain and stores https", () => {
  assert.equal(tryNormalizeWebsite("example.com"), "https://example.com");
  assert.equal(tryNormalizeWebsite("www.example.com/path?a=1"), "https://www.example.com/path?a=1");
  assert.equal(tryNormalizeWebsite("https://example.com"), "https://example.com");
  assert.equal(tryNormalizeWebsite("http://example.com"), "https://example.com");
  for (const input of ["javascript:alert(1)", "localhost", "not a site", "ipfs://abc"]) {
    assert.equal(tryNormalizeWebsite(input), null, input);
  }
});

test("social links reject javascript URLs and values over the length cap", () => {
  const long = "https://example.com/" + "a".repeat(200);
  assert.equal(tryNormalizeXLink("javascript:alert(1)"), null);
  assert.equal(tryNormalizeTelegramLink("javascript:alert(1)"), null);
  assert.equal(tryNormalizeWebsite("javascript:alert(1)"), null);
  assert.equal(tryNormalizeWebsite(long), null);
  assert.equal(tryNormalizeXLink("https://x.com/" + "a".repeat(200)), null);
  assert.ok(validateLaunchForm(form({ website: long })).website);
  assert.equal(validateLaunchForm(form({ twitter: "@okpad", telegram: "t.me/okpad", website: "example.com" })).twitter, undefined);
});

test("encodeMetadata stores normalized links", () => {
  const encoded = JSON.parse(encodeMetadata({ description: "", image: "", twitter: "@okpad", telegram: "t.me/okpad", website: "example.com" }));
  assert.deepEqual(encoded, { description: "", image: "", twitter: "https://x.com/okpad", telegram: "https://t.me/okpad", website: "https://example.com" });
});

test("existing tokens keep their images, including https and ipfs", () => {
  const meta = parseMetadata(JSON.stringify({ image: "ipfs://bafybeigdyrzt", twitter: "https://twitter.com/old", telegram: "", website: "" }));
  assert.equal(meta.image, "ipfs://bafybeigdyrzt");
  assert.equal(resolveImageUrl(meta.image), "https://ipfs.io/ipfs/bafybeigdyrzt");
  assert.equal(resolveImageUrl("https://example.com/old.png"), "https://example.com/old.png");
  assert.equal(resolveImageUrl("https://okpad.family/i/abc123def456"), "/i/abc123def456");
  assert.equal(
    resolveImageUrl("https://okpad.family/token-images/" + "ab".repeat(32) + ".png"),
    "/token-images/" + "ab".repeat(32) + ".png",
  );
  assert.equal(meta.twitter, "https://twitter.com/old");
});

test("stored links are only labelled X or Telegram when they really point there", () => {
  assert.equal(isXLink("https://x.com/okpad"), true);
  assert.equal(isXLink("https://twitter.com/okpad"), true);
  assert.equal(isXLink("https://example.com/okpad"), false);
  assert.equal(isXLink("https://x.com.evil.com/okpad"), false);
  assert.equal(isXLink(""), false);
  assert.equal(isTelegramLink("https://t.me/okpad"), true);
  assert.equal(isTelegramLink("https://example.com/okpad"), false);
  assert.equal(isTelegramLink("https://t.me.evil.com/x"), false);
});

test("ordinary words with 'script' in them are allowed, markup is not", () => {
  assert.equal(sanitizeText("Prescription for boredom, a manuscript", 100), "Prescription for boredom, a manuscript");
  assert.throws(() => sanitizeText("<script>alert(1)</script>", 100));
  assert.throws(() => sanitizeText("javascript:alert(1)", 100));
});
