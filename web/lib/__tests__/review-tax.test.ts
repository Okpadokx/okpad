import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 10
test("tax setting and taxed token pages say direct Uniswap trades skip the tax", () => {
  const note = "Tax only applies to trades made through OKPad. Direct Uniswap trades skip it.";
  assert.ok(read("components/launch/StepFees.tsx").includes(note));
  const view = read("components/TokenView.tsx");
  assert.ok(view.includes(note));
  assert.match(view, /token\.extraTaxBps > 0 \? \(/);
});
