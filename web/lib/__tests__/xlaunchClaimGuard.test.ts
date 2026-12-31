import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("unavailable X launch claims never report a saved link", () => {
  const route = read("app/api/xlaunch/claim/route.ts");
  assert.match(route, /status: 404/);
  assert.match(route, /status: 503/);
  assert.doesNotMatch(route, /ok: true|verifyMessage/);
  const page = read("app/xlaunch/page.tsx");
  assert.doesNotMatch(page, /signMessage|Sign and link wallet/);
  assert.match(page, /No signature is needed yet/);
});
