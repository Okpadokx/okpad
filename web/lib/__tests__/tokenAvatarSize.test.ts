import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("token avatars set width and height so the image does not shift the layout", () => {
  const src = readFileSync(new URL("../../components/TokenAvatar.tsx", import.meta.url), "utf8");
  assert.match(src, /width=\{size\}/);
  assert.match(src, /height=\{size\}/);
});
