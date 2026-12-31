import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { en } from "../../messages/en.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 11
test("SiteHeader links to every app section on desktop, and the phone bar repeats them", () => {
  const header = read("components/SiteHeader.tsx");
  for (const tab of ["explore", "launch", "trade", "earn", "burn"]) assert.ok(header.includes(`/?tab=${tab}`), tab);
  const bar = read("components/SitePhoneNav.tsx");
  for (const tab of ["explore", "launch", "trade", "earn"]) assert.ok(bar.includes(`id: "${tab}"`), tab);
  assert.match(header, /phoneBar \? null : <SitePhoneNav \/>/);
  assert.match(read("components/TokenView.tsx"), /<SiteHeader/);
});

test("the home header and SiteHeader list the same sections in the same order", () => {
  const app = read("components/LaunchApp.tsx");
  const tabs = [...app.slice(app.indexOf("const TABS"), app.indexOf("const MOBILE_TABS")).matchAll(/label: "(\w+)"/g)].map((m) => m[1]);
  const header = read("components/SiteHeader.tsx");
  const links = [...header.slice(header.indexOf("const APP_NAV"), header.indexOf("const MORE_NAV")).matchAll(/label: (?:en\.(\w+)\.(\w+)|"(\w+)")/g)].map((m) => m[3] ?? (en as Record<string, Record<string, string>>)[m[1]][m[2]]);
  assert.deepEqual(links, tabs);
});
