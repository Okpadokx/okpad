import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("metadata is rendered in the document head for every visitor", () => {
  const src = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.match(src, /htmlLimitedBots:\s*\/\.\*\//);
});
