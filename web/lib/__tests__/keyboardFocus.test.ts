import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("form fields keep a visible keyboard focus ring", () => {
  const css = read("app/globals.css");
  assert.match(css, /input:focus-visible/);
  assert.match(css, /textarea:focus-visible/);
  assert.match(css, /select:focus-visible/);
  assert.doesNotMatch(css, /input:focus,\s*select:focus,\s*textarea:focus \{\s*outline: none;/);

  for (const file of [
    "components/launch/fields.tsx",
    "components/TokenComments.tsx",
    "components/ReferralsPanel.tsx",
    "components/VanitySaltMiner.tsx",
    "components/LegalPage.tsx",
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /focus:outline-none|outline-none/, file);
    assert.match(src, /focus-visible:outline/, file);
  }
});
