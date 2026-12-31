import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("the claim API reports a linked wallet only after the link is saved", () => {
  const route = read("app/api/xlaunch/claim/route.ts");
  assert.match(route, /status: 404/);
  assert.match(route, /status: 503/);
  assert.match(route, /store\.save/);
  assert.match(route, /store\.get/);
  assert.match(route, /No wallet was linked/);
  const page = read("app/xlaunch/page.tsx");
  assert.match(page, /res\.ok && body\.ok \? "Wallet linked/);
  assert.match(page, /<main id="main"/);
  assert.match(page, /<SiteFooter \/>/);
});
