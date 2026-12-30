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
  assert.match(header, /hidden items-center gap-0\.5 lg:flex/);
  assert.match(header, /lg:hidden" aria-label="Quick links"/);
  assert.match(read("components/TokenView.tsx"), /<SiteHeader/);
});

// Tablet widths (768-1023px): the desktop section nav stays hidden and the quick-link row
// stays visible, so the Connect control is not pushed out of the header.
test("SiteHeader desktop section nav starts at lg, and quick links stay until lg", () => {
  const header = read("components/SiteHeader.tsx");
  assert.doesNotMatch(header, /md:flex/);
  assert.doesNotMatch(header, /md:hidden/);
  assert.match(header, /lg:flex" aria-label="App sections"/);
  assert.match(header, /lg:hidden" aria-label="Quick links"/);
});
