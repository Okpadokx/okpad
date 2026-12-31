import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("docs security section states there is no independent third-party audit yet", () => {
  const docs = read("app/docs/page.tsx");
  const section = docs.slice(docs.indexOf('id="security-verification"'));
  assert.match(section, /docs_page\.thereIsNoIndependentThird|no independent third-party audit yet/);
  assert.match(read("messages/en.ts"), /no independent third-party audit yet/);
});
