/** Public chain reads refuse a visitor who asks too often. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { makePublicReadLimiter, publicReadDenied } from "../publicReadLimit.ts";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("a visitor over the public read cap gets 429", () => {
  const limiter = makePublicReadLimiter(2);
  const request = { headers: new Headers({ "x-real-ip": "203.0.113.9" }) };
  assert.equal(publicReadDenied(request, limiter), null);
  assert.equal(publicReadDenied(request, limiter), null);
  const denied = publicReadDenied(request, limiter);
  assert.ok(denied);
  assert.equal(denied.status, 429);
});

test("snapshot, metrics, sparklines, token and market routes use the public read cap", () => {
  for (const file of [
    "app/api/snapshot/route.ts",
    "app/api/metrics/route.ts",
    "app/api/sparklines/route.ts",
    "app/api/token/[address]/route.ts",
    "app/api/token/[address]/market/route.ts",
  ]) {
    const src = read(file);
    assert.match(src, /publicReadDenied/, file);
    assert.match(src, /makePublicReadLimiter/, file);
  }
});
