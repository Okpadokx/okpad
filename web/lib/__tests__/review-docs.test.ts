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
