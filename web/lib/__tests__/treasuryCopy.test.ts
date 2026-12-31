/** The 10% row is the OKPad treasury, and its received total includes launch fees. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("docs label the 10% row as OKPad treasury", () => {
  const docs = read("app/docs/page.tsx");
  assert.match(docs, /OKPad treasury/);
  assert.doesNotMatch(docs, /OKPad also received/);
});

test("docs and the burn split use the same treasury name", () => {
  assert.match(read("app/docs/page.tsx"), /OKPad treasury/);
  assert.match(read("app/docs/page.tsx"), /\$10 goes to\s+the OKPad treasury/);
});
