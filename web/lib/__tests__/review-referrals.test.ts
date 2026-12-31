import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 5: referrals must not promise earnings while they are not active.
test("referrals page and panel say coming soon and never promise a 25% share", () => {
  const messages = read("messages/en.ts");
  const page = read("app/referrals/page.tsx") + messages;
  const panel = read("components/ReferralsPanel.tsx") + messages;
  for (const src of [page, panel]) {
    assert.doesNotMatch(src, /25%/);
    assert.doesNotMatch(src, /you earn a share/i);
    assert.doesNotMatch(src, /earn a share of/i);
  }
  assert.match(page, /coming soon and not active yet/);
  assert.match(panel, /coming soon and not active yet/);
});
