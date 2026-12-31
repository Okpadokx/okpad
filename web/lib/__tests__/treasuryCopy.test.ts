/** The 10% row is the OKPad treasury, and its received total includes launch fees. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("fee split labels the 10% row as OKPad treasury and folds launch fees into that total", () => {
  const shares = read("components/analytics/FeeShares.tsx");
  assert.match(shares, /OKPad treasury/);
  assert.match(shares, /treasuryReceivedUsd\(totals\.treasuryUsd, totals\.launchFeesUsd\)/);
  assert.match(shares, /from the pool fee/);
  assert.match(shares, /from launch fees/);
  assert.doesNotMatch(shares, /OKPad also received/);
  assert.match(shares, /supports builders who launch on OKPad/);
  assert.doesNotMatch(shares, /rounded-full|animate-pulse/);
});

test("docs and the burn split use the same treasury name", () => {
  assert.match(read("app/docs/page.tsx"), /OKPad treasury/);
  assert.match(read("app/docs/page.tsx"), /\$10 goes to\s+the OKPad treasury/);
  assert.match(read("components/burn/BurnView.tsx"), /Share term="OKPad treasury"/);
});
