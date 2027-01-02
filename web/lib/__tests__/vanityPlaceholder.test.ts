/** The custom address ending field must keep its full placeholder on a 390px phone. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const src = readFileSync(new URL("../../components/VanitySaltMiner.tsx", import.meta.url), "utf8");

test("the custom address ending placeholder stays complete on a 390px phone", () => {
  assert.match(src, /placeholder="Address ending \(e\.g\. 0cad, beef\)"/);
  const input = src.slice(src.indexOf('aria-label="Custom address ending"') - 400, src.indexOf('aria-label="Custom address ending"') + 500);
  assert.match(input, /placeholder="Address ending \(e\.g\. 0cad, beef\)"/);
  // A 390px row cannot fit this placeholder beside Find address. The field takes the full row
  // on a phone, then sits beside the button from the sm breakpoint up.
  assert.match(input, /\bw-full\b/);
  assert.match(input, /\bbasis-full\b/);
  assert.match(input, /\bsm:flex-1\b/);
  assert.equal(/\bmin-w-0 flex-1\b/.test(input), false);
});
