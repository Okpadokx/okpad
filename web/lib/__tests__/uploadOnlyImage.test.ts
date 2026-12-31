import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("the launch image is upload-only, with no link box", () => {
  const field = read("components/ArtworkField.tsx");
  assert.doesNotMatch(field, /Image link/);
  assert.doesNotMatch(field, /or ipfs/i);
  assert.doesNotMatch(field, /Paste an image link/);
  assert.doesNotMatch(field, /placeholder=/);
  assert.match(field, /type="file"/);
  assert.match(field, /Choose an image, or drag one here/);
  assert.match(field, /Image uploads aren't available right now/);
  const inputs = [...field.matchAll(/<input[\s\S]*?\/>/g)].map((m) => m[0]);
  assert.ok(inputs.length > 0);
  for (const input of inputs) assert.match(input, /type="file"/, "image field has a non-file input: " + input.slice(0, 80));
});

test("old trade and referrals links redirect", () => {
  const mw = read("middleware.ts");
  assert.match(mw, /tab.*=== "trade"/);
  assert.match(mw, /\/referrals/);
  assert.match(mw, /NextResponse\.redirect/);
  assert.doesNotMatch(read("components/SiteHeader.tsx"), /tab=trade/);
  assert.doesNotMatch(read("lib/appTab.ts"), /"trade"/);
});
