import assert from "node:assert/strict";
import test from "node:test";
import { cleanDisplayText, stripHiddenChars } from "../tokenText.ts";

test("display text respects zero and invalid limits", () => {
  for (const limit of [0, -1, NaN, Infinity]) assert.equal(cleanDisplayText("hello", limit), "");
  assert.equal(cleanDisplayText("hello", 1), "…");
  assert.equal(cleanDisplayText("hello", 3.8), "he…");
  assert.equal(cleanDisplayText(null, 5), "");
});

test("display text removes hidden controls while preserving joined emoji", () => {
  assert.equal(stripHiddenChars("ab\u202Ecd\u0000"), "abcd");
  assert.equal(stripHiddenChars("👩‍💻"), "👩‍💻");
  assert.equal(cleanDisplayText("  one\n  two  ", 20), "one two");
});
