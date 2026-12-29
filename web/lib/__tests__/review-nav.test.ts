import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 11
test("SiteHeader links to Explore, Launch, Trade and Earn on desktop and mobile", () => {
  const header = read("components/SiteHeader.tsx");
  for (const tab of ["explore", "launch", "trade", "earn"]) {
    assert.ok(header.includes(`/?tab=${tab}`), tab);
  }
  assert.match(header, /hidden items-center gap-0\.5 md:flex/);
  assert.match(header, /md:hidden" aria-label="Quick links"/);
  assert.match(read("components/TokenView.tsx"), /<SiteHeader/);
});
