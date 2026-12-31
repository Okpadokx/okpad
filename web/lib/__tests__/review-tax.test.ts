import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 10. The token page shows the tax only when the token has one.
test("a taxed token's About panel shows its tax", () => {
  assert.match(read("components/token/TokenAbout.tsx"), /if \(token\.extraTaxBps > 0\) rows\.push/);
});
