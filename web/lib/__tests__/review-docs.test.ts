import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("docs security section states there is no independent third-party audit yet", () => {
  const docs = read("app/docs/page.tsx");
  const section = docs.slice(docs.indexOf('id="security-verification"'));
  assert.match(section, /no independent third-party audit yet/);
});

test("docs optional tax range matches the launch form and the 5% factory cap", () => {
  const docs = read("app/docs/page.tsx");
  const section = docs.slice(docs.indexOf('id="token-tax"'), docs.indexOf('id="holder-dividends"'));
  assert.match(section, /tax of 0% to 5%/);
  assert.doesNotMatch(section, /tax of 1% to 5%/);
  const quotes = read("lib/quotes.ts");
  assert.match(quotes, /bps: 0, label: "0%"/);
  assert.match(quotes, /bps: 500, label: "5%"/);
});

test("docs first screen keeps the Contract addresses link above the phone bar", () => {
  const docs = read("app/docs/page.tsx");
  assert.match(docs, /href="#mainnet-contracts">Contract addresses/);
  // Tighter phone spacing lifts the first-screen link clear of the 53px bar at 390×844.
  // The old py-7 / mb-7 / pb-7 spacing left the link under the bar, so a tap hit Earn.
  assert.match(docs, /<main id="main" className="[^"]*\bpt-5\b[^"]*\bpb-7\b/);
  assert.doesNotMatch(docs, /<main id="main" className="[^"]*\bpy-7\b/);
  assert.match(docs, /className="mb-4 border-b border-white\/\[0\.08\] pb-4 sm:mb-10 sm:pb-9"/);
  assert.doesNotMatch(docs, /className="mb-7 border-b border-white\/\[0\.08\] pb-7 /);
});
